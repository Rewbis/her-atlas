-- Complaints and requests about personal information, sent from the public form
-- (complain.html), and the list of uploads that were never finished.

-- ---------- Complaints ----------

-- Deliberately NOT in the audit log: that keeps everything forever, and these
-- can hold private details that must be erasable. For the same reason approvers
-- can delete a row.
create table public.complaints (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  kind text not null check (kind in ('complaint', 'request')),
  message text not null check (char_length(message) between 1 and 5000),
  name text check (char_length(name) between 1 and 200),
  contact text check (char_length(contact) between 1 and 300),
  received_at timestamptz not null default now(),
  acknowledged_at timestamptz,
  outcome text check (char_length(outcome) between 1 and 5000),
  closed_at timestamptz
);
create index complaints_received on public.complaints (received_at);

alter table public.complaints enable row level security;
revoke all on table public.complaints from anon, authenticated;
grant select, delete, update (acknowledged_at, outcome, closed_at) on table public.complaints to authenticated;

create policy "complaints: approver reads" on public.complaints
  for select to authenticated using (app.is_approver());
create policy "complaints: approver records progress" on public.complaints
  for update to authenticated using (app.is_approver()) with check (app.is_approver());
create policy "complaints: approver deletes" on public.complaints
  for delete to authenticated using (app.is_approver());

-- The only way in. Returns a reference and nothing else, so the public can add
-- but never read. The hourly limit stops a flood; no address is recorded.
create function public.submit_complaint(p_kind text, p_message text, p_name text default null, p_contact text default null)
returns text
language plpgsql security definer set search_path = '' as $fn$
declare
  v_reference text := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
begin
  if (select count(*) from public.complaints where received_at > now() - interval '1 hour') >= 30 then
    raise exception 'The form is very busy. Please try again in an hour.' using errcode = 'PT429';
  end if;
  insert into public.complaints (reference, kind, message, name, contact)
  values (v_reference, p_kind, trim(p_message), nullif(trim(p_name), ''), nullif(trim(p_contact), ''));
  return v_reference;
end $fn$;

-- ---------- Abandoned uploads ----------

-- Files still in quarantine a day after upload. Processing takes seconds and
-- always deletes the original, so these belong to uploads that were cut off.
-- They still contain hidden details such as location.
create function public.abandoned_uploads(p_limit integer default 100)
returns table (path text)
language sql stable security definer set search_path = '' as $fn$
  select o.name from storage.objects o
  where o.bucket_id = 'quarantine' and o.created_at < now() - interval '1 day'
  order by o.created_at limit least(p_limit, 100)
$fn$;

-- ---------- Function privileges ----------

revoke execute on function public.submit_complaint(text, text, text, text), public.abandoned_uploads(integer)
  from public, anon, authenticated;
grant execute on function public.submit_complaint(text, text, text, text) to anon, authenticated;
grant execute on function public.abandoned_uploads(integer) to service_role;
