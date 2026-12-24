-- What the server functions (service_role) may touch, and rules that keep
-- stored files and database rows in step.
--
-- service_role bypasses RLS but still needs table grants, and hosted projects
-- do not give it any by default. Grant only what the functions in
-- supabase/functions use. The audit log is not included.

grant select on table public.profiles, public.submissions to service_role;
grant select, delete on table public.consent_records to service_role;
grant update (form_path) on table public.consent_records to service_role;
grant select, insert, update, delete on table public.media_assets to service_role;
grant delete on table public.submissions to service_role;

-- Used by triggers and checks that run as the calling role.
grant execute on function
  app.is_client(), app.is_iso3_list(text[]), app.is_url_list(text[]),
  app.touch_updated_at(), app.check_details_kind()
  to service_role;

-- Rows that point at stored files are deleted through the `uploads` function,
-- which removes the files first. Deleting them directly would strand personal
-- data in storage with nothing pointing to it.
create function app.has_files(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $fn$
  select exists (select 1 from public.media_assets where submission_id = p_id and review_path is not null)
      or exists (select 1 from public.consent_records where submission_id = p_id and form_path is not null)
$fn$;
revoke execute on function app.has_files(uuid) from public, anon;
grant execute on function app.has_files(uuid) to authenticated;

create policy "submissions: files are removed first" on public.submissions
  as restrictive for delete to authenticated using (not app.has_files(id));
create policy "consent: form is removed first" on public.consent_records
  as restrictive for delete to authenticated using (form_path is null);
create policy "media: file is removed first" on public.media_assets
  as restrictive for delete to authenticated using (review_path is null);
