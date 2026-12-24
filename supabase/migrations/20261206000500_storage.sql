-- Private storage for uploads awaiting review and for signed consent forms.
--
-- Nothing here is public. Files flow one way:
--   1. The contributor uploads into `quarantine`, under <their user id>/<submission id>/...
--      They can add files there but cannot read, list, replace or delete them.
--   2. A server function (milestone 5, service role) strips EXIF/GPS and container
--      metadata, checks type and size, writes the clean file to `review-media` or
--      `consent-forms`, records it in public.media_assets / consent_records, and
--      deletes the quarantined original.
--   3. Approvers read `review-media` and `consent-forms` through short-lived signed URLs.
-- Approved media is published through the media adapter (milestone 7), never from these buckets.
--
-- No video files: cleaning them needs ffmpeg, which server functions cannot run
-- (see docs/ROADMAP.md). Video testimonies are unlisted Vimeo/YouTube links for now.
--
-- Size limits: 50 MB for media, 20 MB for consent forms. The project's global
-- upload limit (set per plan in the Supabase dashboard) also applies and may be lower.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('quarantine', 'quarantine', false, 52428800, array[
    'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/wav', 'audio/x-wav',
    'image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/vtt'
  ]),
  ('review-media', 'review-media', false, 52428800, array[
    'audio/mpeg', 'audio/mp4', 'audio/wav',
    'image/jpeg', 'image/png', 'image/webp', 'text/vtt'
  ]),
  ('consent-forms', 'consent-forms', false, 20971520, array[
    'application/pdf', 'image/jpeg', 'image/png'
  ])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- True if the path is <caller's id>/<a submission the caller may edit>/<file>.
create function app.may_upload_to(p_name text) returns boolean
language sql stable security definer set search_path = '' as $fn$
  select coalesce(
    array_length(storage.foldername(p_name), 1) = 2
    and (storage.foldername(p_name))[1] = auth.uid()::text
    and app.can_edit_submission(app.try_uuid((storage.foldername(p_name))[2])),
    false
  )
$fn$;

create policy "quarantine: contributor uploads to own editable submission" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'quarantine' and app.may_upload_to(name));

create policy "review files: approver reads" on storage.objects
  for select to authenticated
  using (bucket_id in ('review-media', 'consent-forms') and app.is_approver());

revoke execute on function app.may_upload_to(text) from public, anon;
grant execute on function app.may_upload_to(text) to authenticated;
