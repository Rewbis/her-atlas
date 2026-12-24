-- Review dashboard support: an exact preview for approvers, and a queue of
-- email notifications for workflow changes.

-- The same sanitised copy that publishing would create, without publishing it.
create function public.preview_submission(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not app.is_approver() then
    raise exception 'Only an approver can preview' using errcode = '42501';
  end if;
  return app.public_content(p_id);
end $fn$;
revoke execute on function public.preview_submission(uuid) from public, anon;
grant execute on function public.preview_submission(uuid) to authenticated;

-- ---------- Notifications ----------
-- One row per person to tell. Written by a trigger in the same transaction as
-- the change, so none is lost, and sent later by the `notify` server function.
-- Rows hold no titles, countries or text: email is not private, and a message
-- about a testimony must not put a speaker at risk.

create table public.notifications (
  id bigint generated always as identity primary key,
  submission_id uuid not null references public.submissions (id) on delete cascade,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  event public.submission_status not null,
  state text not null default 'pending' check (state in ('pending', 'sending', 'sent', 'failed', 'expired')),
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz
);
create index notifications_open on public.notifications (created_at) where state in ('pending', 'sending');

alter table public.notifications enable row level security;
revoke all on table public.notifications from anon, authenticated, service_role;
-- No policies or grants: only the functions below touch this table.

create function app.queue_notifications() returns trigger
language plpgsql security definer set search_path = '' as $fn$
begin
  -- Approvers hear about new work, and about withdrawals of anything they had seen.
  if new.status = 'submitted' or (new.status = 'withdrawn' and old.status <> 'draft') then
    insert into public.notifications (submission_id, recipient_id, event)
    select new.id, p.id, new.status from public.profiles p
    where p.role = 'approver' and p.status = 'active' and p.id is distinct from auth.uid();
  end if;
  -- Contributors hear about decisions someone else made on their work.
  if new.status in ('changes_requested', 'rejected', 'approved', 'published', 'withdrawn') then
    insert into public.notifications (submission_id, recipient_id, event)
    select new.id, p.id, new.status from public.profiles p
    where p.id = new.author_id and p.role = 'contributor' and p.status = 'active' and p.id is distinct from auth.uid();
  end if;
  return null;
end $fn$;

create trigger submissions_notify after update of status on public.submissions
  for each row when (old.status is distinct from new.status) execute function app.queue_notifications();

-- Hands out unsent notifications. Two callers never get the same row; one left
-- unfinished is offered again after 10 minutes, up to 3 attempts. Anything over
-- a day old is dropped, so switching email on later doesn't send stale news.
create function public.claim_notifications(p_limit integer default 20)
returns table (id bigint, email text, event public.submission_status)
language plpgsql security definer set search_path = '' as $fn$
begin
  update public.notifications n set state = 'expired'
  where n.state in ('pending', 'sending') and n.created_at < now() - interval '1 day';
  update public.notifications n set state = 'failed'
  where n.state = 'sending' and n.attempts >= 3 and n.claimed_at < now() - interval '10 minutes';

  return query
  with picked as (
    select n.id from public.notifications n
    where n.state = 'pending' or (n.state = 'sending' and n.claimed_at < now() - interval '10 minutes')
    order by n.id limit least(p_limit, 50)
    for update skip locked
  ), claimed as (
    update public.notifications n set state = 'sending', claimed_at = now(), attempts = n.attempts + 1
    from picked where n.id = picked.id
    returning n.id, n.recipient_id, n.event
  )
  select c.id, p.email, c.event from claimed c join public.profiles p on p.id = c.recipient_id;
end $fn$;

create function public.finish_notification(p_id bigint, p_ok boolean) returns void
language sql security definer set search_path = '' as $fn$
  update public.notifications set
    state = case when p_ok then 'sent' when attempts >= 3 then 'failed' else 'pending' end,
    sent_at = case when p_ok then now() end
  where id = p_id and state = 'sending'
$fn$;

revoke execute on function app.queue_notifications() from public, anon, authenticated;
revoke execute on function public.claim_notifications(integer), public.finish_notification(bigint, boolean)
  from public, anon, authenticated;
grant execute on function public.claim_notifications(integer), public.finish_notification(bigint, boolean)
  to service_role;
