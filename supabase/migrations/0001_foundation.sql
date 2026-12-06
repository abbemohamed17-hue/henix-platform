-- Phase 0: foundation and staff register.
-- branches, staff, profiles, invites, profile_permissions, audit_log, doc_numbers,
-- role/permission enums, auth helper functions, RLS, audit triggers.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- enums
create type public.app_role as enum ('owner', 'storekeeper', 'sales_clerk', 'accountant');
create type public.app_permission as enum
  ('reports', 'invoices', 'payments', 'expenses', 'customer_balances', 'orders', 'stock');
create type public.branch_kind as enum ('sales', 'mill');
create type public.app_locale as enum ('so', 'en');

-- ---------------------------------------------------------------- tables
create table public.branches (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z]{3}$'),
  name text not null,
  kind public.branch_kind not null,
  currency text not null check (currency in ('USD', 'KES')),
  whatsapp_number text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.doc_numbers (
  branch_id uuid references public.branches(id),
  doc_type text not null check (doc_type in ('EMP', 'RCV', 'ORD', 'DN', 'INV', 'PAY', 'CNT')),
  year int not null,
  last_number int not null default 0,
  created_at timestamptz not null default now()
);
create unique index doc_numbers_key on public.doc_numbers
  (coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid), doc_type, year);

create table public.staff (
  id uuid primary key default gen_random_uuid(),
  staff_no text not null unique,
  full_name text not null check (length(trim(full_name)) > 0),
  title text,
  address text,
  phone text,
  email text,
  branch_id uuid not null references public.branches(id),
  started_on date,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create index on public.staff (branch_id);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  staff_id uuid unique references public.staff(id),
  full_name text not null,
  phone text,
  email text,
  role public.app_role not null,
  branch_id uuid references public.branches(id),
  locale public.app_locale not null default 'so',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  -- staff roles always belong to one branch; owner (and accountant, optionally) may be null = all
  constraint profiles_branch_required check (role in ('owner', 'accountant') or branch_id is not null),
  constraint profiles_staff_required check (role = 'accountant' or staff_id is not null)
);
create index on public.profiles (branch_id);

create table public.profile_permissions (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  permission public.app_permission not null,
  created_at timestamptz not null default now(),
  primary key (profile_id, permission)
);

create table public.invites (
  id uuid primary key default gen_random_uuid(),
  token text not null unique default encode(extensions.gen_random_bytes(24), 'hex'),
  role public.app_role not null,
  branch_id uuid references public.branches(id),
  staff_id uuid references public.staff(id),
  full_name text,
  email text,
  permissions public.app_permission[] not null default '{}',
  created_by uuid references public.profiles(id),
  expires_at timestamptz not null default now() + interval '7 days',
  used_at timestamptz,
  used_by uuid references public.profiles(id),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint invites_branch_required check (role in ('owner', 'accountant') or branch_id is not null),
  constraint invites_staff_required check (role = 'accountant' or staff_id is not null)
);

create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id uuid,
  branch_id uuid,
  table_name text not null,
  row_id text,
  action text not null,
  old jsonb,
  new jsonb,
  created_at timestamptz not null default now()
);
create index on public.audit_log (at desc);
create index on public.audit_log (table_name, row_id);

-- ---------------------------------------------------------------- auth helpers
-- Read role/branch/active from profiles (never from client claims).
create or replace function public.auth_role() returns public.app_role
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid()
$$;

create or replace function public.auth_branch() returns uuid
language sql stable security definer set search_path = public as $$
  select branch_id from public.profiles where id = auth.uid()
$$;

create or replace function public.auth_is_active() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p.is_active from public.profiles p where p.id = auth.uid()), false)
$$;

create or replace function public.auth_staff_id() returns uuid
language sql stable security definer set search_path = public as $$
  select staff_id from public.profiles where id = auth.uid()
$$;

create or replace function public.auth_has_permission(p public.app_permission) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profile_permissions where profile_id = auth.uid() and permission = p)
$$;

-- Is the caller active and allowed to see rows of branch b (owner, or own branch;
-- an accountant with a null branch sees all branches).
create or replace function public.auth_in_branch(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select p.is_active and (p.role = 'owner' or p.branch_id = b or (p.role = 'accountant' and p.branch_id is null))
    from public.profiles p where p.id = auth.uid()), false)
$$;

-- Caller has one of the given roles, is active and works in branch b.
create or replace function public.auth_can(roles public.app_role[], b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.auth_in_branch(b) and public.auth_role() = any(roles)
$$;

-- Accountant read with a ticked permission.
create or replace function public.auth_accountant_can(p public.app_permission, b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.auth_in_branch(b) and public.auth_role() = 'accountant' and public.auth_has_permission(p)
$$;

create or replace function public.auth_is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select public.auth_is_active() and public.auth_role() = 'owner'
$$;

-- Raise unless caller holds one of roles in branch b. Used by posting functions.
create or replace function public.require_role(roles public.app_role[], b uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.auth_can(roles, b) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
end $$;

-- ---------------------------------------------------------------- document numbers
-- next_doc_number(branch, 'INV') -> INV-MOG-2026-0001 ; next_doc_number(null, 'EMP') -> EMP-0001
create or replace function public.next_doc_number(p_branch uuid, p_type text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_year int := case when p_type = 'EMP' then 0 else extract(year from now())::int end;
  v_branch uuid := case when p_type = 'EMP' then null else p_branch end;
  v_n int;
  v_code text;
begin
  insert into public.doc_numbers as d (branch_id, doc_type, year, last_number)
  values (v_branch, p_type, v_year, 1)
  on conflict (coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid), doc_type, year)
  do update set last_number = d.last_number + 1
  returning last_number into v_n;

  if p_type = 'EMP' then
    return 'EMP-' || lpad(v_n::text, 4, '0');
  end if;
  select code into v_code from public.branches where id = v_branch;
  if v_code is null then raise exception 'unknown branch for document number'; end if;
  return p_type || '-' || v_code || '-' || v_year || '-' || lpad(v_n::text, 4, '0');
end $$;
revoke execute on function public.next_doc_number(uuid, text) from public, anon, authenticated;

create or replace function public.staff_set_number() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.staff_no is null or new.staff_no = '' then
    new.staff_no := public.next_doc_number(null, 'EMP');
  end if;
  return new;
end $$;
create trigger staff_number before insert on public.staff
  for each row execute function public.staff_set_number();

-- ---------------------------------------------------------------- audit trigger
create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
begin
  insert into public.audit_log (actor_id, branch_id, table_name, row_id, action, old, new)
  values (auth.uid(), nullif(v_row ->> 'branch_id', '')::uuid, tg_table_name,
          coalesce(v_row ->> 'id', v_row ->> 'profile_id'), lower(tg_op), v_old, v_new);
  return null;
end $$;

create trigger audit after insert or update or delete on public.staff
  for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.profiles
  for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.profile_permissions
  for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.invites
  for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.branches
  for each row execute function public.audit_row();

-- ---------------------------------------------------------------- RLS
alter table public.branches enable row level security;
alter table public.staff enable row level security;
alter table public.profiles enable row level security;
alter table public.profile_permissions enable row level security;
alter table public.invites enable row level security;
alter table public.audit_log enable row level security;
alter table public.doc_numbers enable row level security;

-- branches: everyone active reads, owner writes
create policy branches_read on public.branches for select to authenticated
  using (public.auth_is_active());
create policy branches_owner_write on public.branches for all to authenticated
  using (public.auth_is_owner()) with check (public.auth_is_owner());

-- staff: owner all; others only their own row; accountant none
create policy staff_owner on public.staff for all to authenticated
  using (public.auth_is_owner()) with check (public.auth_is_owner());
create policy staff_self_read on public.staff for select to authenticated
  using (public.auth_is_active() and public.auth_role() <> 'accountant' and id = public.auth_staff_id());

-- profiles: owner all; own row read
create policy profiles_owner on public.profiles for all to authenticated
  using (public.auth_is_owner()) with check (public.auth_is_owner());
create policy profiles_self_read on public.profiles for select to authenticated
  using (public.auth_is_active() and id = auth.uid());

-- profile_permissions: owner all; own read
create policy perms_owner on public.profile_permissions for all to authenticated
  using (public.auth_is_owner()) with check (public.auth_is_owner());
create policy perms_self_read on public.profile_permissions for select to authenticated
  using (public.auth_is_active() and profile_id = auth.uid());

-- invites: owner only (accepting goes through accept_invite with the service key)
create policy invites_owner on public.invites for all to authenticated
  using (public.auth_is_owner()) with check (public.auth_is_owner());

-- audit_log: owner reads; nobody writes directly
create policy audit_owner_read on public.audit_log for select to authenticated
  using (public.auth_is_owner());
revoke insert, update, delete, truncate on public.audit_log from anon, authenticated;

-- doc_numbers: no direct access (only via next_doc_number)
revoke all on public.doc_numbers from anon, authenticated;

-- anon sees nothing in these tables
revoke all on public.branches, public.staff, public.profiles, public.profile_permissions,
  public.invites, public.audit_log from anon;

-- ---------------------------------------------------------------- profile self-service
create or replace function public.set_my_locale(p_locale public.app_locale) returns void
language sql security definer set search_path = public as $$
  update public.profiles set locale = p_locale where id = auth.uid() and is_active;
$$;

-- ---------------------------------------------------------------- invites
-- Owner creates an invite for a staff row (or an accountant). Returns the token.
create or replace function public.create_invite(
  p_role public.app_role, p_branch uuid, p_staff uuid,
  p_full_name text default null, p_email text default null,
  p_permissions public.app_permission[] default '{}'
) returns text language plpgsql security definer set search_path = public as $$
declare v_token text; v_staff public.staff;
begin
  if not public.auth_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_role = 'accountant' then
    if p_staff is not null then raise exception 'accountant invite has no staff row'; end if;
    if coalesce(p_email, '') = '' then raise exception 'accountant needs an email'; end if;
  else
    select * into v_staff from public.staff where id = p_staff;
    if v_staff.id is null then raise exception 'staff row required'; end if;
    if not v_staff.is_active then raise exception 'staff member is not active'; end if;
    if exists (select 1 from public.profiles where staff_id = p_staff) then
      raise exception 'this staff member already has a login';
    end if;
    p_branch := coalesce(p_branch, v_staff.branch_id);
    p_full_name := coalesce(p_full_name, v_staff.full_name);
    p_permissions := '{}';
  end if;
  insert into public.invites (role, branch_id, staff_id, full_name, email, permissions, created_by)
  values (p_role, case when p_role = 'owner' then null else p_branch end, p_staff,
          p_full_name, p_email, coalesce(p_permissions, '{}'), auth.uid())
  returning token into v_token;
  return v_token;
end $$;

-- Public read of an invite by token (for the accept page). Service role only.
create or replace function public.invite_preview(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'role', i.role, 'full_name', i.full_name, 'email', i.email,
    'phone', s.phone, 'branch', b.name,
    'valid', i.used_at is null and i.revoked_at is null and i.expires_at > now())
  from public.invites i
  left join public.staff s on s.id = i.staff_id
  left join public.branches b on b.id = i.branch_id
  where i.token = p_token
$$;

-- Accept: called by the server with the service key after it created the auth user.
-- Works once: locks the invite, checks it, creates the profile and permissions.
create or replace function public.accept_invite(
  p_token text, p_user_id uuid, p_phone text, p_email text, p_locale public.app_locale default 'so'
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_inv public.invites; v_staff public.staff;
begin
  select * into v_inv from public.invites where token = p_token for update;
  if v_inv.id is null then raise exception 'invite not found'; end if;
  if v_inv.used_at is not null then raise exception 'invite already used'; end if;
  if v_inv.revoked_at is not null or v_inv.expires_at <= now() then raise exception 'invite expired'; end if;

  if v_inv.staff_id is not null then
    select * into v_staff from public.staff where id = v_inv.staff_id;
  end if;

  insert into public.profiles (id, staff_id, full_name, phone, email, role, branch_id, locale)
  values (p_user_id, v_inv.staff_id, coalesce(v_staff.full_name, v_inv.full_name, ''),
          coalesce(p_phone, v_staff.phone), coalesce(p_email, v_inv.email, v_staff.email),
          v_inv.role, v_inv.branch_id, coalesce(p_locale, 'so'));

  if v_inv.role = 'accountant' then
    insert into public.profile_permissions (profile_id, permission)
    select p_user_id, unnest(v_inv.permissions) on conflict do nothing;
  end if;

  update public.invites set used_at = now(), used_by = p_user_id where id = v_inv.id;
  return p_user_id;
end $$;
revoke execute on function public.accept_invite(text, uuid, text, text, public.app_locale) from public, anon, authenticated;
revoke execute on function public.invite_preview(text) from public, anon, authenticated;
grant execute on function public.accept_invite(text, uuid, text, text, public.app_locale) to service_role;
grant execute on function public.invite_preview(text) to service_role;

-- Owner sets the accountant's permissions (replace the whole set).
create or replace function public.set_permissions(p_profile uuid, p_permissions public.app_permission[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.auth_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  if (select role from public.profiles where id = p_profile) <> 'accountant' then
    raise exception 'permissions apply to accountants only';
  end if;
  delete from public.profile_permissions where profile_id = p_profile and permission <> all(p_permissions);
  insert into public.profile_permissions (profile_id, permission)
  select p_profile, unnest(p_permissions) on conflict do nothing;
end $$;
