-- Publishing recordings and pictures, ending publication when consent ends,
-- and removing public copies after a withdrawal.
--
-- The `media` server function copies cleaned files to a public place through a
-- provider adapter (functions/_shared/media.mjs). The database decides what may
-- be public, and refuses to publish a testimony whose files are not ready.

-- ---------- Public copies ----------

-- Files here can be opened by anyone who has the address, which is random and
-- only revealed by a live publication. Nobody can list the bucket.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('published-media', 'published-media', true, 52428800, array[
    'audio/mpeg', 'audio/mp4', 'audio/wav', 'image/jpeg', 'image/png', 'image/webp'
  ])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

alter table public.media_assets drop constraint media_assets_provider_check;
alter table public.media_assets add constraint media_assets_provider_check
  check (provider in ('supabase', 'cloudflare_stream', 'vimeo', 'youtube'));
alter table public.media_assets
  add column copied_at timestamptz, -- when the public copy was started
  add column alt_text text check (char_length(alt_text) between 1 and 500);
comment on column public.media_assets.alt_text is 'Public: describes a picture for people who cannot see it.';

grant update (alt_text) on table public.media_assets to authenticated;
create policy "media: describe while editable" on public.media_assets
  for update to authenticated
  using (app.can_edit_submission(submission_id)) with check (app.can_edit_submission(submission_id));

-- ---------- Publication ends when consent does ----------

alter table public.publications add column visible_until timestamptz;

drop policy "publications: public reads what is live" on public.publications;
create policy "publications: public reads what is live" on public.publications
  for select to anon, authenticated
  using (superseded_at is null and unpublished_at is null and visible_from <= now()
    and (visible_until is null or visible_until > now()));

-- "Show until 1 May" includes 1 May.
create function app.consent_ends(p_id uuid) returns timestamptz
language sql stable security definer set search_path = '' as $fn$
  select (c.scope_until + 1)::timestamp at time zone 'UTC' from public.consent_records c where c.submission_id = p_id
$fn$;

-- A changed end date applies at once, without waiting for someone to republish.
create function app.apply_consent_end() returns trigger
language plpgsql security definer set search_path = '' as $fn$
begin
  update public.publications set visible_until = app.consent_ends(new.submission_id)
  where submission_id = new.submission_id and superseded_at is null and unpublished_at is null;
  return null;
end $fn$;
create trigger consent_records_end after update of scope_until on public.consent_records
  for each row when (old.scope_until is distinct from new.scope_until) execute function app.apply_consent_end();

-- ---------- The public copy, now with media ----------

-- Audio only means exactly that: no pictures or video are ever published.
create function app.publishable_media(p_id uuid) returns setof public.media_assets
language sql stable security definer set search_path = '' as $fn$
  select m.* from public.media_assets m
  join public.testimony_details d on d.submission_id = m.submission_id
  where m.submission_id = p_id and m.kind in ('audio', 'image', 'video') and (m.kind = 'audio' or not d.audio_only)
$fn$;

create or replace function app.public_content(p_id uuid) returns jsonb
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
      -- An upload has no url until it has been copied; publishing requires one.
      'media', coalesce((
        select jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'alt', m.alt_text, 'url',
          case m.provider
            when 'youtube' then 'https://www.youtube.com/watch?v=' || m.provider_ref
            when 'vimeo' then 'https://vimeo.com/' || m.provider_ref
            else m.published_url
          end) order by m.created_at, m.id)
        from app.publishable_media(p_id) m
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

-- What must be true before a testimony goes public. Also called by the `media`
-- function before it copies anything (p_files_ready = false).
create function public.check_publishable(p_id uuid, p_files_ready boolean default false) returns void
language plpgsql stable security definer set search_path = '' as $fn$
declare s public.submissions%rowtype;
begin
  if not app.is_approver() then
    raise exception 'Only an approver can publish' using errcode = '42501';
  end if;
  select * into s from public.submissions where id = p_id;
  if not found then
    raise exception 'Submission not found' using errcode = 'P0002';
  end if;
  if s.status not in ('approved', 'published') then
    raise exception 'Only an approved item can be published (it is %)', s.status using errcode = '22023';
  end if;
  if s.kind <> 'testimony' then return; end if;

  if not exists (select 1 from public.consent_records c where c.submission_id = p_id and c.form_path is not null) then
    raise exception 'Publishing is blocked until a signed consent form is attached' using errcode = '23514';
  end if;
  if app.consent_ends(p_id) <= now() then
    raise exception 'Her consent has ended, so this cannot be published' using errcode = '23514';
  end if;
  if exists (select 1 from app.publishable_media(p_id) m where m.review_path is not null and m.metadata_stripped_at is null) then
    raise exception 'Publishing is blocked until metadata has been stripped from every upload' using errcode = '23514';
  end if;
  if exists (select 1 from app.publishable_media(p_id) m where m.kind = 'image' and m.alt_text is null) then
    raise exception 'Describe every picture before publishing' using errcode = '23514';
  end if;
  if p_files_ready and exists (select 1 from app.publishable_media(p_id) m where m.review_path is not null and m.published_url is null) then
    raise exception 'The recordings and pictures have not been copied yet' using errcode = '23514';
  end if;
end $fn$;

create or replace function public.publish_submission(p_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $fn$
declare
  s public.submissions%rowtype;
  v_version integer;
  v_pub uuid;
begin
  perform 1 from public.submissions where id = p_id for update;
  perform public.check_publishable(p_id, true);
  select * into s from public.submissions where id = p_id;

  update public.publications set superseded_at = now()
  where submission_id = p_id and superseded_at is null;

  select coalesce(max(version), 0) + 1 into v_version from public.publications where submission_id = p_id;

  insert into public.publications (submission_id, kind, iso3, version, content, visible_from, visible_until)
  values (p_id, s.kind, s.iso3, v_version, app.public_content(p_id),
    greatest(now(), coalesce(s.publish_after, now())), app.consent_ends(p_id))
  returning id into v_pub;

  update public.submissions set status = 'published' where id = p_id;
  return v_pub;
end $fn$;

-- ---------- Removing public copies ----------

-- Copies that no live publication uses: after a withdrawal, once consent has
-- ended, or when a file was dropped from a later version. A new copy gets 15
-- minutes for its publication to be saved.
create function public.media_to_unpublish(p_limit integer default 25)
returns table (id uuid, provider text, provider_ref text)
language sql stable security definer set search_path = '' as $fn$
  select m.id, m.provider, m.provider_ref
  from public.media_assets m join public.submissions s on s.id = m.submission_id
  where m.review_path is not null and m.provider_ref is not null
    and (s.status = 'withdrawn' or m.copied_at is null or m.copied_at < now() - interval '15 minutes')
    and not exists (
      select 1 from public.publications p
      where p.submission_id = m.submission_id and p.superseded_at is null and p.unpublished_at is null
        and (p.visible_until is null or p.visible_until > now())
        and p.content -> 'media' @> jsonb_build_array(jsonb_build_object('id', m.id))
    )
  order by m.copied_at nulls first limit least(p_limit, 50)
$fn$;

-- ---------- Function privileges ----------

revoke execute on function
  app.consent_ends(uuid), app.apply_consent_end(), app.publishable_media(uuid),
  public.check_publishable(uuid, boolean), public.media_to_unpublish(integer)
  from public, anon, authenticated;
grant execute on function public.check_publishable(uuid, boolean) to authenticated;
grant execute on function public.media_to_unpublish(integer) to service_role;
