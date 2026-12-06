-- Contributions and their review workflow.
--
-- One row in public.submissions per contribution, plus one details row in the
-- table for its kind. Private material (consent records, media awaiting review,
-- review comments) never becomes public. What the public sees is a separate,
-- sanitised copy written to public.publications when an approver publishes.
--
-- States: draft -> submitted -> changes_requested | rejected | approved -> published,
-- and withdrawn (by the contributor, or by an approver on the subject's behalf)
-- from any state except rejected or withdrawn. Clients cannot write status
-- columns; the functions in these migrations are the only way to move a submission.

create type public.submission_kind as enum ('testimony', 'notable_woman', 'indicator_correction');
create type public.submission_status as enum (
  'draft', 'submitted', 'changes_requested', 'rejected', 'approved', 'published', 'withdrawn'
);
create type public.anonymity_level as enum ('named', 'first_name', 'pseudonym', 'anonymous');
create type public.review_decision as enum ('changes_requested', 'rejected', 'approved');

create function app.is_url_list(urls text[]) returns boolean
language sql immutable set search_path = '' as $fn$
  select coalesce((select bool_and(u ~ '^https?://\S+$') from unnest(urls) as u), true)
$fn$;

create table public.submissions (
  id uuid primary key default gen_random_uuid(),
  kind public.submission_kind not null,
  status public.submission_status not null default 'draft',
  author_id uuid not null default auth.uid() references public.profiles (id),
  iso3 text not null check (iso3 ~ '^[A-Z]{3}$'),
  -- Existing record this corrects, e.g. 'wikidata:Q123', 'indicator:women-in-parliament:GBR'.
  target_ref text check (char_length(target_ref) between 1 and 200),
  -- Optional delayed publication (testimony safety).
  publish_after timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  submitted_at timestamptz,
  decided_at timestamptz,
  decided_by uuid references public.profiles (id),
  withdrawn_at timestamptz,
  withdrawn_by uuid references public.profiles (id),
  withdrawal_reason text check (char_length(withdrawal_reason) <= 2000)
);
create index submissions_queue on public.submissions (status, kind, iso3, submitted_at);
create index submissions_author on public.submissions (author_id);
comment on column public.submissions.withdrawal_reason is 'Private. Never published.';

create trigger submissions_touch before update on public.submissions
  for each row execute function app.touch_updated_at();

-- ---------- Access helpers ----------

create function app.can_read_submission(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $fn$
  select app.is_approver() or exists (
    select 1 from public.submissions s
    where s.id = p_id and s.author_id = auth.uid() and app.can_contribute_to(s.iso3)
  )
$fn$;

-- Contents can change while a contributor is drafting or revising. Approvers
-- may also correct things, including after publication: the public keeps
-- seeing the published copy until the approver republishes (a new version).
-- The audit log records every change.
create function app.can_edit_submission(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $fn$
  select exists (
    select 1 from public.submissions s
    where s.id = p_id and (
      (s.author_id = auth.uid() and s.status in ('draft', 'changes_requested') and app.can_contribute_to(s.iso3))
      or (app.is_approver() and s.status in ('draft', 'submitted', 'changes_requested', 'approved', 'published'))
    )
  )
$fn$;

-- Details rows must match their submission's kind.
create function app.check_details_kind() returns trigger
language plpgsql set search_path = '' as $fn$
declare v_kind public.submission_kind;
begin
  -- Runs as the caller, so a submission they cannot see looks missing.
  select kind into v_kind from public.submissions where id = new.submission_id;
  if v_kind is null then
    raise exception 'Submission not found or not editable' using errcode = '42501';
  end if;
  if v_kind is distinct from tg_argv[0]::public.submission_kind then
    raise exception 'Details do not match the submission kind (%)', v_kind using errcode = '23514';
  end if;
  return new;
end $fn$;

alter table public.submissions enable row level security;
revoke all on table public.submissions from anon, authenticated;
grant select, delete on table public.submissions to authenticated;
grant insert (kind, iso3, target_ref, publish_after) on table public.submissions to authenticated;
grant update (iso3, target_ref, publish_after) on table public.submissions to authenticated;

create policy "submissions: read own in scope, or approver" on public.submissions
  for select to authenticated
  using (app.is_approver() or (author_id = auth.uid() and app.can_contribute_to(iso3)));

create policy "submissions: create own draft in scope" on public.submissions
  for insert to authenticated
  with check (author_id = auth.uid() and status = 'draft' and app.can_contribute_to(iso3));

create policy "submissions: edit while editable" on public.submissions
  for update to authenticated
  using (app.can_edit_submission(id))
  with check (app.is_approver() or app.can_contribute_to(iso3));

create policy "submissions: delete own draft" on public.submissions
  for delete to authenticated
  using (author_id = auth.uid() and status = 'draft' and app.can_contribute_to(iso3));

-- ---------- Details: testimony ----------

create table public.testimony_details (
  submission_id uuid primary key references public.submissions (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  transcript text check (char_length(transcript) <= 100000),
  -- BCP 47 tag of the original language, e.g. 'en', 'pt-BR', 'yue'.
  language text not null check (language ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$'),
  translation_en text check (char_length(translation_en) <= 100000),
  translated_by text check (char_length(translated_by) between 1 and 200),
  anonymity public.anonymity_level not null default 'anonymous',
  -- Exactly what to show as attribution: full name, first name or pseudonym. Empty when anonymous.
  public_name text check (char_length(public_name) between 1 and 120),
  voice_altered boolean not null default false,
  face_blur_required boolean not null default false,
  audio_only boolean not null default false,
  content_warnings text[] not null default '{}' check (content_warnings <@ array[
    'domestic_violence', 'sexual_violence', 'child_abuse', 'self_harm', 'suicide',
    'death_and_bereavement', 'war_and_conflict', 'torture', 'trafficking',
    'discrimination', 'medical', 'reproductive_health'
  ]),
  -- Who in-country recorded and vetted it. Kept private for now (see README).
  curator_name text check (char_length(curator_name) between 1 and 200),
  curator_org text check (char_length(curator_org) between 1 and 200),
  updated_at timestamptz not null default now(),
  check ((anonymity = 'anonymous') = (public_name is null)),
  check ((translation_en is null) = (translated_by is null))
);

-- ---------- Details: notable woman ----------

create table public.notable_woman_details (
  submission_id uuid primary key references public.submissions (id) on delete cascade,
  wikidata_qid text check (wikidata_qid ~ '^Q[1-9][0-9]*$'),
  name text not null check (char_length(name) between 1 and 200),
  born integer check (born between -5000 and 2100),
  died integer check (died between -5000 and 2100),
  place text check (char_length(place) between 1 and 200),
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  occupations text[] not null default '{}' check (cardinality(occupations) <= 10),
  description text check (char_length(description) <= 1000),
  source_urls text[] not null default '{}' check (cardinality(source_urls) <= 10 and app.is_url_list(source_urls)),
  updated_at timestamptz not null default now(),
  check (died is null or born is null or died >= born),
  check ((lat is null) = (lng is null))
);

-- ---------- Details: indicator correction ----------

create table public.indicator_correction_details (
  submission_id uuid primary key references public.submissions (id) on delete cascade,
  indicator_id text not null check (indicator_id ~ '^[a-z0-9-]+$'),
  value numeric not null,
  year integer not null check (year between 1900 and 2100),
  source_url text not null check (source_url ~ '^https?://\S+$'),
  note text check (char_length(note) <= 2000),
  updated_at timestamptz not null default now()
);

-- ---------- Consent (testimonies only; private) ----------

create table public.consent_records (
  submission_id uuid primary key references public.submissions (id) on delete cascade,
  -- Where the testimony may be shown and for how long (NULL = until withdrawn).
  scope_where text not null check (char_length(scope_where) between 1 and 1000),
  scope_until date,
  consent_date date not null,
  collected_by text not null check (char_length(collected_by) between 1 and 200),
  -- How the speaker can withdraw, as explained to them.
  withdrawal_instructions text not null check (char_length(withdrawal_instructions) between 1 and 2000),
  -- Object path of the signed form in the private consent-forms bucket.
  -- Written by the server after metadata stripping, never by the client.
  form_path text,
  created_by uuid not null default auth.uid() references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (scope_until is null or scope_until >= consent_date)
);
comment on table public.consent_records is 'Private: speaker consent. Never exposed publicly.';

-- ---------- Media (private until published via the media adapter) ----------

create table public.media_assets (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions (id) on delete cascade,
  kind text not null check (kind in ('video', 'audio', 'image', 'captions')),
  -- Either an upload (review_path set by the server after stripping) or an
  -- unlisted external video given by the contributor.
  review_path text,
  mime_type text,
  bytes bigint check (bytes > 0),
  metadata_stripped_at timestamptz,
  provider text check (provider in ('cloudflare_stream', 'vimeo', 'youtube')),
  provider_ref text check (char_length(provider_ref) between 1 and 500),
  published_url text check (published_url ~ '^https://\S+$'),
  created_at timestamptz not null default now(),
  check (review_path is not null or provider in ('vimeo', 'youtube'))
);
create index media_assets_submission on public.media_assets (submission_id);

-- ---------- Review comments and decisions ----------

create table public.review_comments (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions (id) on delete cascade,
  author_id uuid not null default auth.uid() references public.profiles (id),
  body text not null check (char_length(body) between 1 and 5000),
  created_at timestamptz not null default now()
);
create index review_comments_submission on public.review_comments (submission_id, created_at);

create table public.reviews (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions (id) on delete cascade,
  reviewer_id uuid not null references public.profiles (id),
  decision public.review_decision not null,
  reason text,
  checklist jsonb,
  created_at timestamptz not null default now()
);
create index reviews_submission on public.reviews (submission_id, created_at);

-- ---------- Triggers, grants and policies for the child tables ----------

create trigger testimony_details_kind before insert or update on public.testimony_details
  for each row execute function app.check_details_kind('testimony');
create trigger notable_woman_details_kind before insert or update on public.notable_woman_details
  for each row execute function app.check_details_kind('notable_woman');
create trigger indicator_correction_details_kind before insert or update on public.indicator_correction_details
  for each row execute function app.check_details_kind('indicator_correction');
create trigger consent_records_kind before insert or update on public.consent_records
  for each row execute function app.check_details_kind('testimony');

create trigger testimony_details_touch before update on public.testimony_details
  for each row execute function app.touch_updated_at();
create trigger notable_woman_details_touch before update on public.notable_woman_details
  for each row execute function app.touch_updated_at();
create trigger indicator_correction_details_touch before update on public.indicator_correction_details
  for each row execute function app.touch_updated_at();
create trigger consent_records_touch before update on public.consent_records
  for each row execute function app.touch_updated_at();

do $do$
declare t text;
begin
  foreach t in array array['testimony_details', 'notable_woman_details', 'indicator_correction_details'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
    execute format($p$create policy "%s: read with submission" on public.%I for select to authenticated
                     using (app.can_read_submission(submission_id))$p$, t, t);
    execute format($p$create policy "%s: add while editable" on public.%I for insert to authenticated
                     with check (app.can_edit_submission(submission_id))$p$, t, t);
    execute format($p$create policy "%s: update while editable" on public.%I for update to authenticated
                     using (app.can_edit_submission(submission_id)) with check (app.can_edit_submission(submission_id))$p$, t, t);
    execute format($p$create policy "%s: delete while editable" on public.%I for delete to authenticated
                     using (app.can_edit_submission(submission_id))$p$, t, t);
  end loop;
end $do$;

alter table public.consent_records enable row level security;
revoke all on table public.consent_records from anon, authenticated;
grant select, delete on table public.consent_records to authenticated;
grant insert (submission_id, scope_where, scope_until, consent_date, collected_by, withdrawal_instructions)
  on table public.consent_records to authenticated;
grant update (scope_where, scope_until, consent_date, collected_by, withdrawal_instructions)
  on table public.consent_records to authenticated;
create policy "consent: read with submission" on public.consent_records
  for select to authenticated using (app.can_read_submission(submission_id));
create policy "consent: add while editable" on public.consent_records
  for insert to authenticated
  with check (app.can_edit_submission(submission_id) and created_by = auth.uid());
create policy "consent: update while editable" on public.consent_records
  for update to authenticated
  using (app.can_edit_submission(submission_id)) with check (app.can_edit_submission(submission_id));
create policy "consent: delete while editable" on public.consent_records
  for delete to authenticated using (app.can_edit_submission(submission_id));

alter table public.media_assets enable row level security;
revoke all on table public.media_assets from anon, authenticated;
grant select, delete on table public.media_assets to authenticated;
-- Clients may only register an unlisted external video; uploads are recorded by the server.
grant insert (submission_id, kind, provider, provider_ref) on table public.media_assets to authenticated;
create policy "media: read with submission" on public.media_assets
  for select to authenticated using (app.can_read_submission(submission_id));
create policy "media: add external video while editable" on public.media_assets
  for insert to authenticated
  with check (app.can_edit_submission(submission_id) and provider in ('vimeo', 'youtube') and review_path is null);
create policy "media: remove while editable" on public.media_assets
  for delete to authenticated using (app.can_edit_submission(submission_id));

alter table public.review_comments enable row level security;
revoke all on table public.review_comments from anon, authenticated;
grant select, insert (submission_id, body) on table public.review_comments to authenticated;
create policy "comments: read with submission" on public.review_comments
  for select to authenticated using (app.can_read_submission(submission_id));
create policy "comments: author or approver adds" on public.review_comments
  for insert to authenticated
  with check (
    author_id = auth.uid()
    and app.can_read_submission(submission_id)
    and exists (select 1 from public.submissions s where s.id = submission_id and s.status <> 'withdrawn')
  );

alter table public.reviews enable row level security;
revoke all on table public.reviews from anon, authenticated;
grant select on table public.reviews to authenticated;
create policy "reviews: read with submission" on public.reviews
  for select to authenticated using (app.can_read_submission(submission_id));

-- ---------- Workflow: submit and review ----------

-- Items an approver must confirm before approving a testimony.
create function app.testimony_checklist_items() returns text[]
language sql immutable set search_path = '' as $fn$
  select array[
    'consent_attached', 'anonymity_honoured', 'metadata_stripped', 'transcript_matches_media',
    'no_unconsented_third_parties', 'no_location_risk'
  ]
$fn$;

create function public.submit_submission(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $fn$
declare s public.submissions%rowtype;
begin
  select * into s from public.submissions where id = p_id for update;
  if not found or s.author_id is distinct from auth.uid() or not app.can_contribute_to(s.iso3) then
    raise exception 'Submission not found' using errcode = 'P0002';
  end if;
  if s.status not in ('draft', 'changes_requested') then
    raise exception 'Only a draft or a submission with requested changes can be submitted' using errcode = '22023';
  end if;

  if s.kind = 'testimony' and not exists (
    select 1 from public.testimony_details d
    where d.submission_id = p_id and coalesce(trim(d.transcript), '') <> ''
  ) then
    raise exception 'A testimony needs a title, language and transcript before it is submitted' using errcode = '23514';
  elsif s.kind = 'notable_woman' and not exists (
    select 1 from public.notable_woman_details d
    where d.submission_id = p_id and cardinality(d.source_urls) > 0
  ) then
    raise exception 'A notable woman needs at least one source link' using errcode = '23514';
  elsif s.kind = 'indicator_correction' and not exists (
    select 1 from public.indicator_correction_details d where d.submission_id = p_id
  ) then
    raise exception 'An indicator correction needs a value, year and source' using errcode = '23514';
  end if;

  update public.submissions set status = 'submitted', submitted_at = now() where id = p_id;
end $fn$;

create function public.review_submission(
  p_id uuid, p_decision public.review_decision, p_reason text default null, p_checklist jsonb default null
) returns void
language plpgsql security definer set search_path = '' as $fn$
declare
  s public.submissions%rowtype;
  v_item text;
begin
  if not app.is_approver() then
    raise exception 'Only an approver can review' using errcode = '42501';
  end if;
  select * into s from public.submissions where id = p_id for update;
  if not found then
    raise exception 'Submission not found' using errcode = 'P0002';
  end if;
  if s.status <> 'submitted' then
    raise exception 'Only a submitted item can be reviewed (it is %)', s.status using errcode = '22023';
  end if;
  if p_decision in ('rejected', 'changes_requested') and coalesce(trim(p_reason), '') = '' then
    raise exception 'A reason is required' using errcode = '23514';
  end if;

  if p_decision = 'approved' and s.kind = 'testimony' then
    if not exists (select 1 from public.consent_records c where c.submission_id = p_id and c.form_path is not null) then
      raise exception 'Approval is blocked until a signed consent form is attached' using errcode = '23514';
    end if;
    if exists (
      select 1 from public.media_assets m
      where m.submission_id = p_id and m.review_path is not null and m.metadata_stripped_at is null
    ) then
      raise exception 'Approval is blocked until metadata has been stripped from every upload' using errcode = '23514';
    end if;
    foreach v_item in array app.testimony_checklist_items() loop
      if jsonb_typeof(p_checklist -> v_item) is distinct from 'boolean' or (p_checklist ->> v_item)::boolean is not true then
        raise exception 'Checklist item not confirmed: %', v_item using errcode = '23514';
      end if;
    end loop;
  end if;

  insert into public.reviews (submission_id, reviewer_id, decision, reason, checklist)
  values (p_id, auth.uid(), p_decision, nullif(trim(p_reason), ''), p_checklist);

  update public.submissions
  set status = p_decision::text::public.submission_status, decided_at = now(), decided_by = auth.uid()
  where id = p_id;
end $fn$;
