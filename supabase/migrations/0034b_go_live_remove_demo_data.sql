-- Go-live 2026-12-08 (Abbe: "radera demo"): remove all demo data from production.
-- Runs ONLY on the production database: it is a no-op anywhere the real owner login does not exist
-- (local test DBs, CI). Runs before 0035 (applied by .github/workflows/db-migrate.yml in name order).
-- Keeps: branches, products (+photos), prices, product/material settings, materials, leave types,
-- the real owner (staff EMP-0001) and Abbe (staff EMP-0005) with their logins and invites.
-- A full copy of every table was taken first in schema demo_backup_20261208.
do $$
declare
  keep text[] := array['branches','products','product_prices','product_branch_settings','materials',
                       'material_branch_settings','leave_types','invites','profiles','profile_permissions','staff'];
  keep_staff uuid[];
  keep_profiles uuid[];
  lst text;
  r record;
begin
  if not exists (select 1 from auth.users where id = '92f657f6-a669-47d9-8201-6d9a9e7938fa') then
    raise notice 'demo cleanup skipped: not the production database';
    return;
  end if;

  select array_agg(id) into keep_staff from public.staff where staff_no in ('EMP-0001', 'EMP-0005');
  select array_agg(p.id) into keep_profiles from public.profiles p where p.staff_id = any(keep_staff);
  if coalesce(array_length(keep_staff, 1), 0) <> 2 or coalesce(array_length(keep_profiles, 1), 0) < 1
     or not ('92f657f6-a669-47d9-8201-6d9a9e7938fa' = any(keep_profiles)) then
    raise exception 'demo cleanup stopped: the owner and Abbe were not found as expected';
  end if;

  select string_agg(format('public.%I', c.relname), ', ') into lst
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r' and not (c.relname = any(keep));

  -- the append-only guards block TRUNCATE; switch them off for this one statement only
  for r in select t.tgname, c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid
            join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and not t.tgisinternal and (t.tgtype & 32) <> 0 loop
    execute format('alter table public.%I disable trigger %I', r.relname, r.tgname);
  end loop;
  execute 'truncate ' || lst || ' restart identity';
  for r in select t.tgname, c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid
            join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and not t.tgisinternal and (t.tgtype & 32) <> 0 loop
    execute format('alter table public.%I enable trigger %I', r.relname, r.tgname);
  end loop;

  -- invites may point at demo staff or demo logins
  update public.invites set created_by = null
   where created_by is not null and not (created_by = any(coalesce(keep_profiles, '{}')));
  update public.invites set used_by = null
   where used_by is not null and not (used_by = any(coalesce(keep_profiles, '{}')));
  delete from public.invites where staff_id is not null and not (staff_id = any(coalesce(keep_staff, '{}')));

  -- keep only the logins tied to the real owner and Abbe (profiles follow by cascade)
  delete from auth.users u where not (u.id = any(coalesce(keep_profiles, '{}')));
  delete from public.profiles where not (id = any(coalesce(keep_profiles, '{}')));
  delete from public.staff where not (id = any(coalesce(keep_staff, '{}')));
end $$;
