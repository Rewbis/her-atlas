-- Members, roles and invites.
--
-- There is no public sign-up (see supabase/config.toml). A person gets an
-- account only by being invited (contributors) or listed in configuration
-- (approvers). Roles live in public.profiles, never in user-editable JWT metadata.
--
-- Convention for every table in public:
--   * RLS is enabled.
--   * Supabase's broad default grants are revoked and only what each role needs is granted back.
--   * Workflow state changes go through SECURITY DEFINER functions (see the
--     submissions migration), so clients never update status columns directly.

create schema if not exists app;
revoke all on schema app from public;
grant usage on schema app to anon, authenticated, service_role;
comment on schema app is 'Internal helpers. Not exposed through the Supabase API.';

-- ---------- Small helpers ----------

create function app.is_iso3_list(codes text[]) returns boolean
language sql immutable set search_path = '' as $$
  select cardinality(codes) > 0
     and coalesce((select bool_and(c ~ '^[A-Z]{3}$') from unnest(codes) as c), true)
$$;

create function app.try_uuid(t text) returns uuid
language plpgsql immutable set search_path = '' as $$
begin
  return t::uuid;
exception when others then
  return null;
end $$;

create function app.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- True when the current database role is one of the client-facing API roles.
-- Server-side code (service_role, migrations, triggers owned by postgres) is not.
create function app.is_client() returns boolean
language sql stable set search_path = '' as $$
  select current_user in ('anon', 'authenticated')
$$;

-- ---------- Profiles ----------

create type public.app_role as enum ('contributor', 'approver');
create type public.member_status as enum ('active', 'suspended', 'removed');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  role public.app_role not null default 'contributor',
  status public.member_status not null default 'active',
  display_name text check (char_length(display_name) between 1 and 120),
  -- Countries a contributor may write about. NULL = any country.
  country_scope text[] check (country_scope is null or app.is_iso3_list(country_scope)),
  invited_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on column public.profiles.country_scope is 'ISO3 codes the contributor may write about; NULL means any country. Ignored for approvers.';

create trigger profiles_touch before update on public.profiles
  for each row execute function app.touch_updated_at();

-- Role checks used by RLS policies. SECURITY DEFINER so they can read
-- profiles without recursing into the profiles policies.
create function app.is_approver() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'approver' and status = 'active'
  )
$$;

create function app.is_active_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and status = 'active')
$$;

create function app.can_contribute_to(p_iso3 text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and status = 'active'
      and (role = 'approver' or country_scope is null or p_iso3 = any (country_scope))
  )
$$;

-- Approvers may change a contributor's status and scope. Contributors may only
-- change their display name. Nobody changes an approver's status through the
-- API (approvers are managed by configuration), and roles are never granted
-- to the API roles at all.
create function app.guard_profile_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not app.is_client() then
    return new;
  end if;
  if (new.status, new.country_scope) is distinct from (old.status, old.country_scope) then
    if not app.is_approver() then
      raise exception 'Only an approver can change status or country scope' using errcode = '42501';
    end if;
    if old.role = 'approver' and new.status is distinct from old.status then
      raise exception 'Approver accounts are managed by configuration' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

create trigger profiles_guard before update on public.profiles
  for each row execute function app.guard_profile_update();

alter table public.profiles enable row level security;
revoke all on table public.profiles from anon, authenticated;
grant select on table public.profiles to authenticated;
grant update (display_name, status, country_scope) on table public.profiles to authenticated;

create policy "profiles: read own or approver" on public.profiles
  for select to authenticated
  using (id = auth.uid() or app.is_approver());

create policy "profiles: update own or approver" on public.profiles
  for update to authenticated
  using (id = auth.uid() or app.is_approver())
  with check (id = auth.uid() or app.is_approver());

-- ---------- Invites ----------

create table public.invites (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  country_scope text[] check (country_scope is null or app.is_iso3_list(country_scope)),
  invited_by uuid not null default auth.uid() references public.profiles (id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  -- Set when the matching account is created (the invite email is sent then).
  user_id uuid references auth.users (id) on delete set null,
  linked_at timestamptz,
  revoked_at timestamptz,
  check (expires_at > created_at)
);
create unique index invites_one_open_per_email on public.invites (email)
  where linked_at is null and revoked_at is null;

alter table public.invites enable row level security;
revoke all on table public.invites from anon, authenticated;
grant select, insert (email, country_scope, expires_at) on table public.invites to authenticated;
grant update (revoked_at, expires_at) on table public.invites to authenticated;

create policy "invites: approver reads" on public.invites
  for select to authenticated using (app.is_approver());
create policy "invites: approver creates" on public.invites
  for insert to authenticated
  with check (app.is_approver() and invited_by = auth.uid());
create policy "invites: approver revokes" on public.invites
  for update to authenticated using (app.is_approver()) with check (app.is_approver());

-- ---------- Approvers (configuration, not code) ----------

-- Emails that become approvers. Filled by public.bootstrap_approver(), which
-- only the service role can call (a seed script reads APPROVER_EMAILS from .env).
create table app.approver_emails (
  email text primary key check (email = lower(email)),
  added_at timestamptz not null default now()
);
revoke all on table app.approver_emails from public, anon, authenticated;

create function public.bootstrap_approver(p_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(trim(p_email));
  v_user uuid;
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Not an email address';
  end if;
  insert into app.approver_emails (email) values (v_email) on conflict do nothing;
  select id into v_user from auth.users where lower(email) = v_email;
  if v_user is not null then
    insert into public.profiles (id, email, role, status)
    values (v_user, v_email, 'approver', 'active')
    on conflict (id) do update set role = 'approver', status = 'active', country_scope = null;
  end if;
end $$;
comment on function public.bootstrap_approver is 'Service role only. Marks an email as an approver, now or when the account is created.';

-- ---------- New accounts ----------

-- Runs when Supabase Auth creates a user (only via an invite or the admin API,
-- since sign-up is disabled). Without a matching approver entry or open invite,
-- the account gets no profile and therefore no access beyond public data.
create function app.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(new.email);
  v_invite public.invites%rowtype;
begin
  if exists (select 1 from app.approver_emails where email = v_email) then
    insert into public.profiles (id, email, role) values (new.id, v_email, 'approver');
    return new;
  end if;

  select * into v_invite from public.invites
  where email = v_email and linked_at is null and revoked_at is null and expires_at > now()
  order by created_at desc limit 1
  for update;

  if found then
    insert into public.profiles (id, email, role, country_scope, invited_by)
    values (new.id, v_email, 'contributor', v_invite.country_scope, v_invite.invited_by);
    update public.invites set user_id = new.id, linked_at = now() where id = v_invite.id;
  end if;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function app.handle_new_user();
