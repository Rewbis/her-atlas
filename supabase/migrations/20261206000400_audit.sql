-- Append-only audit log: who did what, when, with previous and new values.
--
-- Every insert, update and delete on the tables below writes one row here,
-- from a trigger, in the same transaction. Nobody can change or remove a row
-- through the API: there are no update/delete grants, and a trigger refuses
-- UPDATE, DELETE and TRUNCATE for every role, including the service role.
-- (A database superuser could still disable triggers; that is outside the app's control.)
--
-- Note for the DPIA: old/new values include personal data (e.g. consent
-- records, profile emails). Access is approver-only. How this squares with
-- erasure requests needs legal review; see docs/DATA_PROTECTION.md (milestone 8).

create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id uuid,                       -- auth.uid() of the person; NULL = server/system
  action text not null check (action in ('insert', 'update', 'delete')),
  table_name text not null,
  row_id text,
  old_values jsonb,
  new_values jsonb
);
create index audit_log_row on public.audit_log (table_name, row_id, at);
create index audit_log_actor on public.audit_log (actor_id, at);

alter table public.audit_log enable row level security;
revoke all on table public.audit_log from anon, authenticated;
grant select on table public.audit_log to authenticated;
create policy "audit: approver reads" on public.audit_log
  for select to authenticated using (app.is_approver());

create function app.refuse_audit_change() returns trigger
language plpgsql set search_path = '' as $fn$
begin
  raise exception 'The audit log is append-only' using errcode = '42501';
end $fn$;

create trigger audit_log_no_update before update or delete on public.audit_log
  for each row execute function app.refuse_audit_change();
create trigger audit_log_no_truncate before truncate on public.audit_log
  for each statement execute function app.refuse_audit_change();

create function app.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $fn$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
begin
  if tg_op = 'UPDATE' and v_old = v_new then
    return null;
  end if;
  insert into public.audit_log (actor_id, action, table_name, row_id, old_values, new_values)
  values (
    auth.uid(), lower(tg_op), tg_table_name,
    coalesce(v_row ->> 'id', v_row ->> 'submission_id', v_row ->> 'email'),
    v_old, v_new
  );
  return null;
end $fn$;

do $do$
declare t text;
begin
  foreach t in array array[
    'profiles', 'invites', 'submissions', 'testimony_details', 'notable_woman_details',
    'indicator_correction_details', 'consent_records', 'media_assets', 'review_comments',
    'reviews', 'publications', 'support_services'
  ] loop
    execute format(
      'create trigger %I after insert or update or delete on public.%I for each row execute function app.audit_row()',
      t || '_audit', t
    );
  end loop;
end $do$;

create trigger approver_emails_audit after insert or update or delete on app.approver_emails
  for each row execute function app.audit_row();

revoke execute on function app.refuse_audit_change(), app.audit_row() from public, anon, authenticated;
