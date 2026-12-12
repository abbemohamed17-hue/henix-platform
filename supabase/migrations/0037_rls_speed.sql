-- Quality pass, performance: access checks ran once per row.
--
-- Every policy called helpers such as auth_can(roles, branch_id). They are SECURITY DEFINER SQL
-- functions, which Postgres never inlines, so each row of each table paid for several function
-- calls that looked up the user's profile again. Measured on a scratch copy with two years of
-- Mogadishu trading (60 000 orders, 182 000 stock moves): the counter took 39 s, the stock page
-- 25 s, the order list 4.5 s.
--
-- Fix: rewrite each policy and view so the per-row part is a plain comparison with values that
-- Postgres computes once per query (uncorrelated sub-selects become InitPlans):
--   auth_in_branch(x)  ->  (select auth_all_branches()) OR (x = (select auth_branch()) AND (select auth_is_active()))
--   auth_can(R, x)     ->  auth_in_branch(x) AND (select auth_role()) = ANY (R)
--   auth_accountant_can(P, x) -> auth_in_branch(x) AND (select auth_role()) = 'accountant' AND (select auth_has_permission(P))
--   the wrappers (auth_hr, auth_maint, auth_maint_read, auth_routines, auth_fleet, auth_board)
--   expand to those; zero-argument helpers are wrapped in (select ...).
-- The rules are the same as before: same roles, same branches, same active flag. The helper
-- functions stay as they were for use inside other functions. tests/db/access*.test.ts prove it.

create or replace function public.auth_all_branches() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p.is_active and (p.role = 'owner' or (p.role = 'accountant' and p.branch_id is null))
                   from public.profiles p where p.id = auth.uid()), false)
$$;
revoke all on function public.auth_all_branches() from public, anon;
grant execute on function public.auth_all_branches() to authenticated, service_role;

create or replace function pg_temp.fast_rls(e text) returns text language plpgsql as $f$
declare
  arg constant text := '([A-Za-z_][A-Za-z0-9_.]*)';            -- a column, maybe table-qualified
  arr constant text := '(ARRAY\[[^]]*\](::app_role\[\])?)';
  inb constant text := '((select public.auth_all_branches()) OR (\1 = (select public.auth_branch()) AND (select public.auth_is_active())))';
begin
  if e is null then return null; end if;
  -- wrappers first, written out as the helpers they call
  e := regexp_replace(e, '(^|[^.\w])auth_hr\(' || arg || '\)', '\1auth_can(ARRAY[''owner''::app_role, ''hr''::app_role], \2)', 'g');
  e := regexp_replace(e, '(^|[^.\w])auth_maint\(' || arg || '\)', '\1auth_can(ARRAY[''owner''::app_role, ''storekeeper''::app_role, ''production_operator''::app_role, ''mechanic''::app_role], \2)', 'g');
  e := regexp_replace(e, '(^|[^.\w])auth_routines\(' || arg || '\)', '\1auth_can(ARRAY[''owner''::app_role, ''storekeeper''::app_role, ''hr''::app_role], \2)', 'g');
  e := regexp_replace(e, '(^|[^.\w])auth_fleet\(' || arg || '\)', '\1auth_can(ARRAY[''owner''::app_role, ''storekeeper''::app_role, ''sales_clerk''::app_role], \2)', 'g');
  e := regexp_replace(e, '(^|[^.\w])auth_board\(' || arg || '\)', '\1auth_can(ARRAY[''owner''::app_role, ''storekeeper''::app_role, ''production_operator''::app_role, ''hr''::app_role, ''mechanic''::app_role], \2)', 'g');
  e := regexp_replace(e, '(^|[^.\w])auth_maint_read\(' || arg || '\)', '\1((auth_in_branch(\2) AND (select public.auth_role()) <> ''accountant''::app_role) OR auth_accountant_can(''mill''::app_permission, \2))', 'g');
  e := regexp_replace(e, '(^|[^.\w])auth_is_me\(' || arg || '\)', '\1((select public.auth_is_active()) AND \2 IS NOT NULL AND \2 = (select public.auth_staff_id()))', 'g');
  -- zero-argument helpers: once per query
  e := regexp_replace(e, '(^|[^.\w])(auth_is_owner|auth_is_active|auth_role|auth_staff_id|auth_branch)\(\)', '\1(select public.\2())', 'g');
  -- the core helpers
  e := regexp_replace(e, '(^|[^.\w])auth_can\(' || arr || ', ' || arg || '\)', '\1(auth_in_branch(\4) AND (select public.auth_role()) = ANY (\2))', 'g');
  e := regexp_replace(e, '(^|[^.\w])auth_accountant_can\(([^,()]+), ' || arg || '\)', '\1(auth_in_branch(\3) AND (select public.auth_role()) = ''accountant''::app_role AND (select public.auth_has_permission(\2)))', 'g');
  e := regexp_replace(e, '(^|[^.\w])auth_in_branch\(' || arg || '\)', '\1' || replace(inb, '\1', '\2'), 'g');
  if e ~ '(^|[^.\w])auth_(can|in_branch|accountant_can|hr|maint|maint_read|routines|fleet|board|is_me)\(' then
    raise exception 'fast_rls: helper left in expression: %', e;
  end if;
  return e;
end $f$;

do $$
declare r record; u text; c text; v record; def text;
begin
  for r in select schemaname, tablename, policyname, qual, with_check from pg_policies where schemaname = 'public' loop
    u := pg_temp.fast_rls(r.qual); c := pg_temp.fast_rls(r.with_check);
    if u is distinct from r.qual or c is distinct from r.with_check then
      execute format('alter policy %I on %I.%I', r.policyname, r.schemaname, r.tablename)
        || coalesce(' using (' || u || ')', '') || coalesce(' with check (' || c || ')', '');
    end if;
  end loop;
  for v in select c.oid, c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'v'
                                                     and pg_get_viewdef(c.oid) ~ 'auth_' loop
    def := pg_temp.fast_rls(pg_get_viewdef(v.oid));
    execute format('create or replace view public.%I as %s', v.relname, def);  -- keeps owner, grants and options
  end loop;
end $$;

-- customer_balances summed invoice_total() once per invoice (a function call with its own lookups);
-- sorting customers by balance computed every invoice of the branch: 3 s at two years of data.
-- Same sum as invoice_total() (invoice amount plus all its adjustments), computed set-based.
-- The view is not security_invoker; its WHERE limits customers to the reader's branch, and a
-- customer's invoices belong to the customer's branch.
create or replace view public.customer_balances as
 select c.id as customer_id, c.branch_id, c.name, c.phone, c.location, c.credit_limit_minor, b.currency,
        (coalesce(i.total, 0))::bigint as invoiced_minor,
        (coalesce(p.total, 0))::bigint as paid_minor,
        ((coalesce(i.total, 0) - coalesce(p.total, 0)))::bigint as balance_minor
   from public.customers c
   join public.branches b on b.id = c.branch_id
   left join lateral (select sum(inv.total_minor + coalesce(adj.s, 0)) as total
                        from public.invoices inv
                        left join lateral (select sum(a.amount_minor) s from public.invoice_adjustments a where a.invoice_id = inv.id) adj on true
                       where inv.customer_id = c.id) i on true
   left join lateral (select sum(cp.amount_minor) as total from public.customer_payments cp where cp.customer_id = c.id) p on true
  where (((select public.auth_all_branches()) or (c.branch_id = (select public.auth_branch()) and (select public.auth_is_active())))
          and (select public.auth_role()) = any (array['owner'::app_role, 'sales_clerk'::app_role]))
     or (((select public.auth_all_branches()) or (c.branch_id = (select public.auth_branch()) and (select public.auth_is_active())))
          and (select public.auth_role()) = 'accountant'::app_role and (select public.auth_has_permission('customer_balances'::app_permission)));

create index if not exists invoice_adjustments_invoice_id_idx on public.invoice_adjustments (invoice_id);
