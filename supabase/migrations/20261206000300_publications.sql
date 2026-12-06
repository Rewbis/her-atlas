-- What the public can read.
--
-- Publishing copies a sanitised version of an approved submission into
-- public.publications. The copy is built here in the database, so anonymity
-- rules are applied in one place whatever the client sends:
--   * anonymous testimonies carry no attribution;
--   * testimonies carry only a country (iso3), never a place or coordinates;
--   * consent, curator, contributor and review details are never copied.
-- Republishing adds a new version and supersedes the old one. Withdrawing
-- marks the current version unpublished. Rows are never deleted, so history is
-- kept (approvers can read it) while public access ends.

create table public.publications (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions (id),
  kind public.submission_kind not null,
  iso3 text not null check (iso3 ~ '^[A-Z]{3}$'),
  version integer not null check (version > 0),
  content jsonb not null,
  -- Public from this moment (later than published_at when publication is delayed).
  visible_from timestamptz not null,
  published_at timestamptz not null default now(),
  superseded_at timestamptz,
  unpublished_at timestamptz,
  unique (submission_id, version)
);
create unique index publications_one_current on public.publications (submission_id)
  where superseded_at is null;
create index publications_public on public.publications (kind, iso3)
  where superseded_at is null and unpublished_at is null;

alter table public.publications enable row level security;
revoke all on table public.publications from anon, authenticated;
grant select on table public.publications to anon, authenticated;

create policy "publications: public reads what is live" on public.publications
  for select to anon, authenticated
  using (superseded_at is null and unpublished_at is null and visible_from <= now());

create policy "publications: approver reads history" on public.publications
  for select to authenticated using (app.is_approver());

-- ---------- Support services per country (curated, public) ----------

create table public.support_services (
  id uuid primary key default gen_random_uuid(),
  iso3 text not null check (iso3 ~ '^[A-Z]{3}$'),
  name text not null check (char_length(name) between 1 and 200),
  description text check (char_length(description) <= 1000),
  url text check (url ~ '^https://\S+$'),
  phone text check (char_length(phone) between 1 and 50),
  languages text[] not null default '{}',
  last_checked date,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (url is not null or phone is not null)
);
create index support_services_iso3 on public.support_services (iso3, sort_order);

create trigger support_services_touch before update on public.support_services
  for each row execute function app.touch_updated_at();

alter table public.support_services enable row level security;
revoke all on table public.support_services from anon, authenticated;
grant select on table public.support_services to anon, authenticated;
grant insert, update, delete on table public.support_services to authenticated;

create policy "support: anyone reads" on public.support_services
  for select to anon, authenticated using (true);
create policy "support: approver adds" on public.support_services
  for insert to authenticated with check (app.is_approver());
create policy "support: approver edits" on public.support_services
  for update to authenticated using (app.is_approver()) with check (app.is_approver());
create policy "support: approver removes" on public.support_services
  for delete to authenticated using (app.is_approver());

-- ---------- Building the public copy ----------

create function app.public_content(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare
  s public.submissions%rowtype;
  v jsonb;
begin
  select * into s from public.submissions where id = p_id;

  if s.kind = 'testimony' then
    select jsonb_build_object(
      'title', d.title,
      'transcript', d.transcript,
      'language', d.language,
      'translation_en', d.translation_en,
      'translated_by', d.translated_by,
      'anonymity', d.anonymity,
      'attribution', case when d.anonymity = 'anonymous' then null else d.public_name end,
      'audio_only', d.audio_only,
      'content_warnings', to_jsonb(d.content_warnings),
      'media', coalesce((
        select jsonb_agg(jsonb_build_object('kind', m.kind, 'provider', m.provider, 'url', m.published_url)
                         order by m.created_at)
        from public.media_assets m
        where m.submission_id = p_id and m.published_url is not null
      ), '[]'::jsonb)
    ) into v
    from public.testimony_details d where d.submission_id = p_id;

  elsif s.kind = 'notable_woman' then
    select jsonb_build_object(
      'wikidata_qid', d.wikidata_qid, 'name', d.name, 'born', d.born, 'died', d.died,
      'place', d.place, 'lat', d.lat, 'lng', d.lng,
      'occupations', to_jsonb(d.occupations), 'description', d.description,
      'source_urls', to_jsonb(d.source_urls), 'curated', true
    ) into v
    from public.notable_woman_details d where d.submission_id = p_id;

  else
    select jsonb_build_object(
      'indicator_id', d.indicator_id, 'value', d.value, 'year', d.year,
      'source_url', d.source_url, 'note', d.note
    ) into v
    from public.indicator_correction_details d where d.submission_id = p_id;
  end if;

  if v is null then
    raise exception 'Submission has no details to publish' using errcode = '23514';
  end if;
  return v || jsonb_build_object('target_ref', s.target_ref);
end $fn$;

-- ---------- Workflow: publish and withdraw ----------

create function public.publish_submission(p_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $fn$
declare
  s public.submissions%rowtype;
  v_version integer;
  v_pub uuid;
begin
  if not app.is_approver() then
    raise exception 'Only an approver can publish' using errcode = '42501';
  end if;
  select * into s from public.submissions where id = p_id for update;
  if not found then
    raise exception 'Submission not found' using errcode = 'P0002';
  end if;
  if s.status not in ('approved', 'published') then
    raise exception 'Only an approved item can be published (it is %)', s.status using errcode = '22023';
  end if;

  update public.publications set superseded_at = now()
  where submission_id = p_id and superseded_at is null;

  select coalesce(max(version), 0) + 1 into v_version from public.publications where submission_id = p_id;

  insert into public.publications (submission_id, kind, iso3, version, content, visible_from)
  values (p_id, s.kind, s.iso3, v_version, app.public_content(p_id), greatest(now(), coalesce(s.publish_after, now())))
  returning id into v_pub;

  update public.submissions set status = 'published' where id = p_id;
  return v_pub;
end $fn$;

-- Withdrawal must always be possible for the contributor, even if they have
-- since been suspended or moved out of scope. An approver can also withdraw on
-- behalf of a speaker who asks. The reason is stored privately.
-- Removing media from the public provider is done by the media adapter (milestone 7),
-- which picks up withdrawn submissions that still have published media.
create function public.withdraw_submission(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $fn$
declare s public.submissions%rowtype;
begin
  select * into s from public.submissions where id = p_id for update;
  if not found or not (s.author_id = auth.uid() or app.is_approver()) then
    raise exception 'Submission not found' using errcode = 'P0002';
  end if;
  if s.status in ('withdrawn', 'rejected') then
    raise exception 'This item is already % ', s.status using errcode = '22023';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'A reason is required (it is kept private)' using errcode = '23514';
  end if;

  update public.publications set unpublished_at = now()
  where submission_id = p_id and unpublished_at is null;

  update public.submissions
  set status = 'withdrawn', withdrawn_at = now(), withdrawn_by = auth.uid(), withdrawal_reason = trim(p_reason)
  where id = p_id;
end $fn$;

-- ---------- Function privileges ----------
-- Postgres lets PUBLIC execute new functions, and Supabase adds default grants
-- for the API roles. Take all of that away, then grant back only what is needed.

revoke execute on all functions in schema app from public, anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

-- Called by RLS policies and triggers that run as the client's role.
grant execute on function
  app.is_approver(), app.is_active_member(), app.can_contribute_to(text),
  app.can_read_submission(uuid), app.can_edit_submission(uuid),
  app.is_iso3_list(text[]), app.is_url_list(text[]), app.try_uuid(text), app.is_client(),
  app.touch_updated_at(), app.guard_profile_update(), app.check_details_kind()
  to authenticated;
grant execute on function app.is_iso3_list(text[]), app.is_url_list(text[]) to anon;

-- Workflow actions for signed-in members (each checks the caller itself).
grant execute on function
  public.submit_submission(uuid),
  public.review_submission(uuid, public.review_decision, text, jsonb),
  public.publish_submission(uuid),
  public.withdraw_submission(uuid, text)
  to authenticated;

grant execute on function public.bootstrap_approver(text) to service_role;
