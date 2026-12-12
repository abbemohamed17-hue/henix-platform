-- 0075: the company wall (0071) on tables created after it.
-- 0071 put one restrictive "company_wall" policy on every table with a non-empty branch_id that
-- existed then. M-Pesa/eTIMS (0073) and the offline queue (0074) were built in parallel and
-- arrived later, so they get the same wall here. Any other branch table still without it is
-- covered too; tests/db/companies.test.ts fails if one is ever missed again.
do $$
declare r record;
begin
  for r in
    select c.table_name from information_schema.columns c
    join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
    where c.table_schema = 'public' and c.column_name = 'branch_id' and c.is_nullable = 'NO'
      and not exists (select 1 from pg_policies p
                       where p.schemaname = 'public' and p.tablename = c.table_name and p.policyname = 'company_wall')
  loop
    execute format('create policy company_wall on public.%I as restrictive for all to authenticated
                    using (branch_id = any ((select public.auth_company_branches())::uuid[]))
                    with check (branch_id = any ((select public.auth_company_branches())::uuid[]))', r.table_name);
  end loop;
end $$;
