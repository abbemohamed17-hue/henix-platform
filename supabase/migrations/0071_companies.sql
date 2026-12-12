-- F5: several companies (feed mills) in one platform.
--
-- A company owns branches; every branch-scoped row therefore belongs to exactly one company.
-- Products, materials, logins (profiles), invites and the audit log carry company_id directly
-- because they have no branch (or may have none). Today there is one company, Henix: this
-- migration creates it and attaches every existing row to it, so nothing changes for Henix.
--
-- The rule: a login may only ever read or write rows of its own company. Enforced in three layers:
--  1. Helper functions. auth_in_branch(b) (and so auth_can, auth_accountant_can, can_report,
--     auth_hr, auth_maint*, auth_routines, auth_fleet, auth_board, require_role and every
--     SECURITY DEFINER function built on them) now also demands that branch b belongs to the
--     caller's company. Owners and all-branch accountants see all branches of their company only.
--  2. One RESTRICTIVE policy "company_wall" per table (to authenticated). Restrictive policies are
--     ANDed with the existing permissive ones, so every existing policy inherits the company
--     check without being rewritten. Tables with branch_id: branch_id must be one of the caller's
--     company branches. branches/products/materials/profiles/invites/audit_log: company_id.
--  3. The six report views that run as their owner (not security_invoker) and had the all-branches
--     test written out inline get the same company check (they bypass table policies).
-- Plus: a trigger refuses rows that point at a product or material of another company, owners
-- are counted per company ("there must always be one active owner"), and invites/profiles are
-- tied to the company of their branch.
--
-- Functions redefined here (existing): auth_in_branch, create_invite, accept_invite,
-- set_permissions, set_quality_limits, profiles_keep_an_owner. Same signatures, same rules for
-- Henix, plus the company check.
-- New: companies table, auth_company, auth_company_branches, _default_company,
-- set_company_settings, public_brand (service role), platform_create_company (service role).

-- 1 ---------------------------------------------------------------------------------- companies
create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 80),          -- on documents: "Henix Feeds"
  short_name text not null check (length(trim(short_name)) between 1 and 30), -- in the app bar: "Henix"
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,30}$'),
  logo_url text check (logo_url is null or (logo_url ~ '^https://' and length(logo_url) <= 400)),
  primary_color text not null default '#1F5132' check (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  accent_color text not null default '#F2C14E' check (accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  default_currency text not null default 'USD' check (default_currency ~ '^[A-Z]{3}$'),
  phone text check (phone is null or phone ~ '^\+[0-9]{9,15}$'),
  whatsapp text check (whatsapp is null or whatsapp ~ '^\+[0-9]{9,15}$'),
  created_at timestamptz not null default now()
);
alter table public.companies enable row level security;

-- Henix: the company every existing row belongs to. Same name, logo and colours the app shows today.
insert into public.companies (name, short_name, slug, logo_url, primary_color, accent_color, default_currency, created_at)
values ('Henix Feeds', 'Henix', 'henix', 'https://henixgroup.co.ke/wp-content/uploads/2024/01/henix-green.png',
        '#1F5132', '#F2C14E', 'USD', '2026-01-01T00:00:00Z');

-- The first company (Henix). Used only where a row is written with no login and no branch to
-- tell the company (database scripts, the existing test fixtures).
create or replace function public._default_company() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.companies order by created_at, id limit 1
$$;

-- 2 ------------------------------------------------------------------- company_id on the tables
alter table public.branches add column company_id uuid references public.companies(id);
alter table public.products add column company_id uuid references public.companies(id);
alter table public.materials add column company_id uuid references public.companies(id);
alter table public.profiles add column company_id uuid references public.companies(id);
alter table public.invites add column company_id uuid references public.companies(id);
update public.branches set company_id = public._default_company() where company_id is null;
update public.products set company_id = public._default_company() where company_id is null;
update public.materials set company_id = public._default_company() where company_id is null;
update public.profiles set company_id = public._default_company() where company_id is null;
update public.invites set company_id = public._default_company() where company_id is null;
alter table public.branches alter column company_id set not null;
alter table public.products alter column company_id set not null;
alter table public.materials alter column company_id set not null;
alter table public.profiles alter column company_id set not null;
alter table public.invites alter column company_id set not null;
create index on public.branches (company_id);
create index on public.products (company_id);
create index on public.materials (company_id);
create index on public.profiles (company_id);

-- audit_log is append-only (no UPDATE): a constant default fills the existing rows without
-- touching them, then the default is dropped and a trigger fills new rows.
do $$ begin
  execute format('alter table public.audit_log add column company_id uuid default %L', public._default_company());
end $$;
alter table public.audit_log alter column company_id drop default;
create index on public.audit_log (company_id, at desc);

-- Names are unique per company now (another mill may also sell "Layers Mash 50kg").
alter table public.products drop constraint products_import_name_bag_size_kg_key;
alter table public.products add constraint products_company_import_name_bag_size_key unique (company_id, import_name, bag_size_kg);
alter table public.materials drop constraint materials_name_key;
alter table public.materials add constraint materials_company_name_key unique (company_id, name);

-- 3 ------------------------------------------------------------------------------ auth helpers
create or replace function public.auth_company() returns uuid
language sql stable security definer set search_path = public as $$
  select company_id from public.profiles where id = auth.uid()
$$;

-- Every branch of the caller's company (empty for anonymous callers).
create or replace function public.auth_company_branches() returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(b.id), '{}'::uuid[])
  from public.branches b join public.profiles p on p.company_id = b.company_id
  where p.id = auth.uid()
$$;

-- Redefined: as before (owner, own branch, or all-branch accountant; active), and branch b must
-- belong to the caller's company.
create or replace function public.auth_in_branch(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select p.is_active
       and exists (select 1 from public.branches br where br.id = b and br.company_id = p.company_id)
       and (p.role = 'owner' or p.branch_id = b or (p.role = 'accountant' and p.branch_id is null))
    from public.profiles p where p.id = auth.uid()), false)
$$;

revoke all on function public.auth_company(), public.auth_company_branches(), public._default_company() from public, anon;
revoke all on function public._default_company() from authenticated;
grant execute on function public.auth_company(), public.auth_company_branches() to authenticated, service_role;
grant execute on function public._default_company() to service_role;

-- 4 ------------------------------------------------- fill and check company_id on new rows
create or replace function public._company_fill() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_from_branch uuid;
begin
  if tg_op = 'UPDATE' and new.company_id is distinct from old.company_id then
    raise exception 'a row cannot move to another company' using errcode = '42501';
  end if;
  if tg_table_name in ('profiles', 'invites') then
    if new.branch_id is not null then
      select company_id into v_from_branch from public.branches where id = new.branch_id;
    elsif new.staff_id is not null then
      select b.company_id into v_from_branch from public.staff s join public.branches b on b.id = s.branch_id where s.id = new.staff_id;
    end if;
    new.company_id := coalesce(new.company_id, v_from_branch, public.auth_company(), public._default_company());
    if v_from_branch is not null and v_from_branch <> new.company_id then
      raise exception 'the branch belongs to another company' using errcode = '42501';
    end if;
    if new.staff_id is not null and not exists (
         select 1 from public.staff s join public.branches b on b.id = s.branch_id
          where s.id = new.staff_id and b.company_id = new.company_id) then
      raise exception 'the staff member belongs to another company' using errcode = '42501';
    end if;
  else
    new.company_id := coalesce(new.company_id, public.auth_company(), public._default_company());
  end if;
  return new;
end $$;

create trigger company_fill before insert or update on public.branches for each row execute function public._company_fill();
create trigger company_fill before insert or update on public.products for each row execute function public._company_fill();
create trigger company_fill before insert or update on public.materials for each row execute function public._company_fill();
create trigger company_fill before insert or update on public.profiles for each row execute function public._company_fill();
create trigger company_fill before insert or update on public.invites for each row execute function public._company_fill();

-- audit rows: the company of the row, of its branch, of the login it is about, or of the actor
create or replace function public._audit_company() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_row jsonb := coalesce(new.new, new.old);
begin
  if new.company_id is null then
    new.company_id := coalesce(
      case when new.table_name = 'companies' then nullif(v_row ->> 'id', '')::uuid end,
      nullif(v_row ->> 'company_id', '')::uuid,
      (select company_id from public.branches where id = new.branch_id),
      (select company_id from public.profiles where id = nullif(v_row ->> 'profile_id', '')::uuid),
      (select company_id from public.profiles where id = new.actor_id),
      public._default_company());
  end if;
  return new;
end $$;
create trigger audit_company before insert on public.audit_log for each row execute function public._audit_company();

-- A row of a branch may only point at a product or material of the same company.
create or replace function public._company_refs_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_row jsonb := to_jsonb(new); v_branch uuid := nullif(v_row ->> 'branch_id', '')::uuid;
        i int := 0; v_col text; v_tab text; v_id uuid; v_ok boolean;
begin
  if v_branch is null then return new; end if;
  while i < tg_nargs loop
    v_col := tg_argv[i]; v_tab := tg_argv[i + 1]; i := i + 2;
    v_id := nullif(v_row ->> v_col, '')::uuid;
    continue when v_id is null;
    execute format('select exists (select 1 from public.%I t join public.branches b on b.company_id = t.company_id
                    where t.id = $1 and b.id = $2)', v_tab) into v_ok using v_id, v_branch;
    if not v_ok then
      raise exception 'that % belongs to another company', case v_tab when 'products' then 'product' else 'material' end
        using errcode = '42501';
    end if;
  end loop;
  return new;
end $$;

do $$
declare r record;
begin
  for r in
    select c.conrelid::regclass::text as tab,
           string_agg(format('%L, %L', a.attname, c.confrelid::regclass::text), ', ' order by a.attname) as args,
           string_agg(quote_ident(a.attname), ', ' order by a.attname) as cols
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
    where c.contype = 'f' and c.confrelid in ('public.products'::regclass, 'public.materials'::regclass)
      and c.connamespace = 'public'::regnamespace
      and exists (select 1 from pg_attribute x where x.attrelid = c.conrelid and x.attname = 'branch_id' and not x.attisdropped)
    group by c.conrelid
  loop
    execute format('create trigger company_refs before insert or update of %s, branch_id on public.%I for each row execute function public._company_refs_check(%s)',
                   r.cols, r.tab, r.args);
  end loop;
end $$;

-- "There must always be one active owner": now per company.
create or replace function public.profiles_keep_an_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.role = 'owner' and old.is_active
     and (tg_op = 'DELETE' or new.role <> 'owner' or not new.is_active) then
    perform pg_advisory_xact_lock(hashtext('owners'));
    if not exists (select 1 from public.profiles p
                    where p.role = 'owner' and p.is_active and p.id <> old.id and p.company_id = old.company_id) then
      raise exception 'There must always be one active owner. Make someone else an owner first.';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

-- 5 ------------------------------------------------------------- the wall: restrictive policies
do $$
declare r record;
begin
  -- every table with a branch_id that is never empty
  for r in
    select c.table_name from information_schema.columns c
    join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
    where c.table_schema = 'public' and c.column_name = 'branch_id' and c.is_nullable = 'NO'
  loop
    execute format('create policy company_wall on public.%I as restrictive for all to authenticated
                    using (branch_id = any ((select public.auth_company_branches())::uuid[]))
                    with check (branch_id = any ((select public.auth_company_branches())::uuid[]))', r.table_name);
  end loop;
end $$;

create policy company_wall on public.branches as restrictive for all to authenticated
  using (company_id = (select public.auth_company())) with check (company_id = (select public.auth_company()));
create policy company_wall on public.products as restrictive for all to authenticated
  using (company_id = (select public.auth_company())) with check (company_id = (select public.auth_company()));
create policy company_wall on public.materials as restrictive for all to authenticated
  using (company_id = (select public.auth_company())) with check (company_id = (select public.auth_company()));
create policy company_wall on public.profiles as restrictive for all to authenticated
  using (company_id = (select public.auth_company())) with check (company_id = (select public.auth_company()));
create policy company_wall on public.invites as restrictive for all to authenticated
  using (company_id = (select public.auth_company())) with check (company_id = (select public.auth_company()));
create policy company_wall on public.audit_log as restrictive for all to authenticated
  using (company_id = (select public.auth_company())) with check (company_id = (select public.auth_company()));

create or replace function public._same_company_profile(p_profile uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = p_profile and company_id = public.auth_company())
$$;
revoke all on function public._same_company_profile(uuid) from public, anon;
grant execute on function public._same_company_profile(uuid) to authenticated;
create policy company_wall on public.profile_permissions as restrictive for all to authenticated
  using (public._same_company_profile(profile_id)) with check (public._same_company_profile(profile_id));

-- companies: a login reads its own company; changes go through set_company_settings()
create policy companies_read on public.companies for select to authenticated
  using (id = (select public.auth_company()) and (select public.auth_is_active()));
revoke insert, update, delete, truncate on public.companies from anon, authenticated;
create trigger audit after insert or update or delete on public.companies for each row execute function public.audit_row();

-- 6 -------------------------------------------------- report views that run as their owner
-- "(all branches) OR (x = my branch AND active)" becomes "(all branches AND x in my company) OR ..."
do $$
declare v record; def text; fixed text;
begin
  for v in select c.oid, c.relname from pg_class c
           where c.relnamespace = 'public'::regnamespace and c.relkind = 'v'
             and pg_get_viewdef(c.oid) ~ 'auth_all_branches' loop
    def := pg_get_viewdef(v.oid);
    fixed := regexp_replace(def,
      '\( SELECT auth_all_branches\(\) AS auth_all_branches\) OR \(\(([A-Za-z_][A-Za-z0-9_.]*) = \( SELECT auth_branch\(\) AS auth_branch\)\)',
      '(( SELECT auth_all_branches() AS auth_all_branches) AND (\1 = ANY (( SELECT auth_company_branches() AS auth_company_branches)::uuid[]))) OR ((\1 = ( SELECT auth_branch() AS auth_branch))',
      'g');
    if fixed ~ 'auth_all_branches\(\) AS auth_all_branches\) OR' then
      raise exception 'view % still lets all branches through without the company check', v.relname;
    end if;
    execute format('create or replace view public.%I as %s', v.relname, fixed);
  end loop;
end $$;

-- 7 ------------------------------------------------------- owner functions with a company check
create or replace function public.create_invite(p_role public.app_role, p_branch uuid, p_staff uuid,
  p_full_name text default null, p_email text default null, p_permissions public.app_permission[] default '{}')
returns text language plpgsql security definer set search_path = public as $$
declare v_token text; v_staff public.staff; v_company uuid := public.auth_company();
begin
  if not public.auth_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_branch is not null and not exists (select 1 from public.branches where id = p_branch and company_id = v_company) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_role = 'accountant' then
    if p_staff is not null then raise exception 'accountant invite has no staff row'; end if;
    if coalesce(p_email, '') = '' then raise exception 'accountant needs an email'; end if;
  else
    select s.* into v_staff from public.staff s join public.branches b on b.id = s.branch_id
     where s.id = p_staff and b.company_id = v_company;
    if v_staff.id is null then raise exception 'staff row required'; end if;
    if not v_staff.is_active then raise exception 'staff member is not active'; end if;
    if exists (select 1 from public.profiles where staff_id = p_staff) then
      raise exception 'this staff member already has a login';
    end if;
    p_branch := coalesce(p_branch, v_staff.branch_id);
    p_full_name := coalesce(p_full_name, v_staff.full_name);
    p_permissions := '{}';
  end if;
  insert into public.invites (role, branch_id, staff_id, full_name, email, permissions, created_by, company_id)
  values (p_role, case when p_role = 'owner' then null else p_branch end, p_staff,
          p_full_name, p_email, coalesce(p_permissions, '{}'), auth.uid(), v_company)
  returning token into v_token;
  return v_token;
end $$;

-- The new login joins the company of its invite.
create or replace function public.accept_invite(p_token text, p_user_id uuid, p_phone text, p_email text,
  p_locale public.app_locale default 'so')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_inv public.invites; v_staff public.staff;
begin
  select * into v_inv from public.invites where token = p_token for update;
  if v_inv.id is null then raise exception 'invite not found'; end if;
  if v_inv.used_at is not null then raise exception 'invite already used'; end if;
  if v_inv.revoked_at is not null or v_inv.expires_at <= now() then raise exception 'invite expired'; end if;

  if v_inv.staff_id is not null then
    select * into v_staff from public.staff where id = v_inv.staff_id;
    if not v_staff.is_active then raise exception 'invite expired'; end if;
  end if;

  insert into public.profiles (id, staff_id, full_name, phone, email, role, branch_id, locale, company_id)
  values (p_user_id, v_inv.staff_id, coalesce(v_staff.full_name, v_inv.full_name, ''),
          coalesce(p_phone, v_staff.phone), coalesce(p_email, v_inv.email, v_staff.email),
          v_inv.role, v_inv.branch_id, coalesce(p_locale, 'so'), v_inv.company_id);

  if v_inv.role = 'accountant' then
    insert into public.profile_permissions (profile_id, permission)
    select p_user_id, unnest(v_inv.permissions) on conflict do nothing;
  end if;

  update public.invites set used_at = now(), used_by = p_user_id where id = v_inv.id;
  return p_user_id;
end $$;

create or replace function public.set_permissions(p_profile uuid, p_permissions public.app_permission[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.auth_is_owner() or not public._same_company_profile(p_profile) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if (select role from public.profiles where id = p_profile) <> 'accountant' then
    raise exception 'permissions apply to accountants only';
  end if;
  delete from public.profile_permissions where profile_id = p_profile and permission <> all(p_permissions);
  insert into public.profile_permissions (profile_id, permission)
  select p_profile, unnest(p_permissions) on conflict do nothing;
end $$;

create or replace function public.set_quality_limits(p_kind text, p_id uuid, p_max_moisture numeric,
  p_max_aflatoxin numeric, p_min_protein numeric)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.auth_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_max_moisture is not null and (p_max_moisture < 0 or p_max_moisture > 100)
     or p_min_protein is not null and (p_min_protein < 0 or p_min_protein > 100)
     or p_max_aflatoxin is not null and (p_max_aflatoxin < 0 or p_max_aflatoxin > 10000) then
    raise exception 'a limit is out of range' using errcode = 'P0001';
  end if;
  if p_kind = 'product' then
    update public.products set qc_max_moisture_pct = p_max_moisture, qc_max_aflatoxin_ppb = p_max_aflatoxin,
           qc_min_protein_pct = p_min_protein where id = p_id and company_id = public.auth_company();
  elsif p_kind = 'material' then
    update public.materials set qc_max_moisture_pct = p_max_moisture, qc_max_aflatoxin_ppb = p_max_aflatoxin,
           qc_min_protein_pct = p_min_protein where id = p_id and company_id = public.auth_company();
  else
    raise exception 'unknown kind' using errcode = 'P0001';
  end if;
  if not found then raise exception 'not found' using errcode = 'P0001'; end if;
end $$;

-- 8 -------------------------------------------------------------- the owner's company settings
create or replace function public.set_company_settings(p_name text, p_short_name text, p_logo_url text,
  p_primary_color text, p_accent_color text, p_phone text, p_whatsapp text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.auth_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.companies set
    name = trim(p_name), short_name = trim(p_short_name), logo_url = nullif(trim(coalesce(p_logo_url, '')), ''),
    primary_color = upper(trim(p_primary_color)), accent_color = upper(trim(p_accent_color)),
    phone = nullif(trim(coalesce(p_phone, '')), ''), whatsapp = nullif(trim(coalesce(p_whatsapp, '')), '')
  where id = public.auth_company();
  if not found then raise exception 'not allowed' using errcode = '42501'; end if;
end $$;
revoke all on function public.set_company_settings(text, text, text, text, text, text, text) from public, anon;
grant execute on function public.set_company_settings(text, text, text, text, text, text, text) to authenticated;

-- 9 -------------------------------------------------------------- branding for public pages
-- Name, logo, colours and phone of the company a public link or shop code belongs to. Nothing
-- else: no ids, no branch data. Service key only (the public pages rate-limit first); an unknown
-- key returns null and the page shows the platform default.
create or replace function public.public_brand(p_kind text, p_key text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_branch uuid; v_company uuid; c public.companies;
begin
  if p_key is null or length(p_key) > 200 then return null; end if;
  if p_kind = 'shop' then
    select id into v_branch from public.branches where code = upper(p_key);
  elsif length(p_key) < 40 then
    return null;
  elsif p_kind = 'order' then
    select branch_id into v_branch from public.order_links where token = p_key;
  elsif p_kind = 'customer' then
    select cu.branch_id into v_branch from public.customer_pages pg join public.customers cu on cu.id = pg.customer_id where pg.token = p_key;
  elsif p_kind = 'quote' then
    select q.branch_id into v_branch from public.quote_views qv join public.quotes q on q.id = qv.quote_id where qv.token = p_key;
  elsif p_kind = 'lot' then
    select l.branch_id into v_branch from public.lot_verify_codes v join public.finished_lots l on l.id = v.lot_id where v.token = p_key;
  elsif p_kind = 'invite' then
    select company_id into v_company from public.invites where token = p_key;
  elsif p_kind = 'trip' then
    select r.branch_id into v_branch from public.delivery_trip_links t join public.delivery_runs r on r.id = t.run_id where t.token = p_key;
  else
    return null;
  end if;
  if v_company is null then select company_id into v_company from public.branches where id = v_branch; end if;
  if v_company is null then return null; end if;
  select * into c from public.companies where id = v_company;
  return jsonb_build_object('name', c.name, 'short_name', c.short_name, 'logo_url', c.logo_url,
    'primary_color', c.primary_color, 'accent_color', c.accent_color, 'phone', c.phone, 'whatsapp', c.whatsapp);
end $$;
revoke all on function public.public_brand(text, text) from public, anon, authenticated;
grant execute on function public.public_brand(text, text) to service_role;

-- 10 ----------------------------------------------------------- platform admin: a new company
-- Creates the company, its first branch, a staff row for the owner and an owner invite. Only the
-- service key (scripts/new-company.mjs) or a database admin may call it; there is no in-app screen.
create or replace function public.platform_create_company(
  p_name text, p_short_name text, p_slug text, p_currency text,
  p_branch_code text, p_branch_name text, p_branch_kind public.branch_kind,
  p_owner_name text, p_owner_phone text default null, p_owner_email text default null,
  p_logo_url text default null, p_primary_color text default null, p_accent_color text default null,
  p_phone text default null, p_whatsapp text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_company uuid; v_branch uuid; v_staff uuid; v_token text;
begin
  if not (coalesce(auth.role(), '') = 'service_role' or (auth.uid() is null and auth.role() is null and session_user = 'postgres')) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if coalesce(trim(p_owner_name), '') = '' then raise exception 'the owner needs a name'; end if;
  insert into public.companies (name, short_name, slug, logo_url, primary_color, accent_color, default_currency, phone, whatsapp)
  values (trim(p_name), trim(coalesce(nullif(trim(p_short_name), ''), p_name)), lower(trim(p_slug)), nullif(trim(coalesce(p_logo_url, '')), ''),
          upper(coalesce(nullif(trim(p_primary_color), ''), '#1F5132')), upper(coalesce(nullif(trim(p_accent_color), ''), '#F2C14E')),
          upper(trim(p_currency)), nullif(trim(coalesce(p_phone, '')), ''), nullif(trim(coalesce(p_whatsapp, '')), ''))
  returning id into v_company;
  insert into public.branches (code, name, kind, currency, whatsapp_number, company_id)
  values (upper(trim(p_branch_code)), trim(p_branch_name), p_branch_kind, upper(trim(p_currency)), nullif(trim(coalesce(p_whatsapp, '')), ''), v_company)
  returning id into v_branch;
  insert into public.staff (full_name, title, phone, email, branch_id)
  values (trim(p_owner_name), 'Owner', nullif(trim(coalesce(p_owner_phone, '')), ''), nullif(trim(coalesce(p_owner_email, '')), ''), v_branch)
  returning id into v_staff;
  insert into public.invites (role, branch_id, staff_id, full_name, email, company_id, expires_at)
  values ('owner', null, v_staff, trim(p_owner_name), nullif(trim(coalesce(p_owner_email, '')), ''), v_company, now() + interval '14 days')
  returning token into v_token;
  return jsonb_build_object('company_id', v_company, 'branch_id', v_branch, 'staff_id', v_staff, 'invite_token', v_token);
end $$;
revoke all on function public.platform_create_company(text, text, text, text, text, text, public.branch_kind, text, text, text, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.platform_create_company(text, text, text, text, text, text, public.branch_kind, text, text, text, text, text, text, text, text)
  to service_role;

revoke all on function public._company_fill(), public._audit_company(), public._company_refs_check() from public, anon, authenticated;
grant select on public.companies to authenticated, service_role;
