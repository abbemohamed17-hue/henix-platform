-- Fix pass: (1) views that lost security_invoker in 0037 must still follow the rules of their base
-- tables; (2) a hard upper limit on bags per line and stock sums that cannot overflow.
--
-- 1. 0037 rebuilt the views without security_invoker. A view that is not security_invoker runs
--    with its owner's rights, so its WHERE clause is the ONLY access rule. stock_by_product,
--    stock_available and raw_stock only checked the branch, so hr, mechanics and an accountant with
--    only the "reports" tick read stock quantities that stock_moves hides from them (0 rows).
--    The branch test is kept and the role / permission test of the base policies is added, written
--    with the cheap InitPlan helpers (select auth_role()), (select auth_has_permission(..)).
--      stock_moves_read      owner, storekeeper, sales_clerk | accountant with 'stock'
--      stock_moves_mill_read gate_clerk, production_operator | accountant with 'mill'
--    Reports (sales_lines, sales_by_*, stock_value, daily_overview, expenses_by_*) stay on the
--    'reports' tick: that tick is defined as "sales, stock value and expense reports" (docs/02) and
--    lib/reports.ts reads exactly these. sales_lines is NOT changed here because migration 0043
--    redefines it (corrections) and sales_by_* read it; a stricter line-level rule would have to be
--    added inside that definition.
--    Reviewed and unchanged: customer_balances, invoice_status (same rule as invoices / the
--    customer_balances tick), leave_balances (same rule as leave_requests), staff_names (names only,
--    open to every active user of the branch by design, see tests/db/access.test.ts).
--
-- 2. Bags per line are capped at 100 000 (a truck carries a few hundred). Existing rows are not
--    checked (NOT VALID) so the migration cannot fail on old data; every new or changed row is.
--    Stock views add up in bigint and clamp the integer they show, so a bad total can never make a
--    view fail for everyone.

-- ===== 1. views =====

create or replace view public.stock_by_product as
 select b.id as branch_id, p.id as product_id, p.name, p.name_so, p.bag_size_kg,
        least(greatest(coalesce(s.bags, 0::bigint), -2147483648), 2147483647)::integer as bags,
        coalesce(pbs.reorder_level_bags, 0) as reorder_level_bags,
        (coalesce(s.bags, 0::bigint) <= coalesce(pbs.reorder_level_bags, 0)) as is_low
   from public.branches b
   cross join public.products p
   left join public.product_branch_settings pbs on pbs.product_id = p.id and pbs.branch_id = b.id
   left join lateral (select sum(m.qty_bags)::bigint as bags from public.stock_moves m
                       where m.branch_id = b.id and m.product_id = p.id) s on true
  where p.is_active and b.kind = any (array['sales'::branch_kind, 'mill'::branch_kind]) and coalesce(pbs.is_sold_here, true)
    and ((select public.auth_all_branches()) or (b.id = (select public.auth_branch()) and (select public.auth_is_active())))
    and ((select public.auth_role()) = any (array['owner'::app_role, 'storekeeper'::app_role, 'sales_clerk'::app_role,
                                                   'gate_clerk'::app_role, 'production_operator'::app_role])
         or ((select public.auth_role()) = 'accountant'::app_role
             and ((select public.auth_has_permission('stock'::app_permission)) or (select public.auth_has_permission('mill'::app_permission)))));

create or replace view public.stock_available with (security_invoker = true) as
 select s.branch_id, s.product_id, s.name, s.name_so, s.bag_size_kg, s.bags, s.reorder_level_bags, s.is_low,
        least(coalesce(r.reserved, 0::bigint), 2147483647)::integer as reserved_bags,
        least(greatest(s.bags::bigint - coalesce(r.reserved, 0::bigint), -2147483648), 2147483647)::integer as available_bags
   from public.stock_by_product s
   left join lateral (select sum(ol.bags)::bigint as reserved
                        from public.order_lines ol join public.orders o on o.id = ol.order_id
                       where o.branch_id = s.branch_id and ol.product_id = s.product_id
                         and o.status = 'confirmed'::order_status
                         and not exists (select 1 from public.dispatches d where d.order_id = o.id)) r on true;

create or replace view public.raw_stock as
 select b.id as branch_id, m.id as material_id, m.name, m.kind, m.bag_kg,
        least(greatest(coalesce(s.kg, 0::bigint), -2147483648), 2147483647)::integer as kg,
        coalesce(mbs.reorder_level_kg, 0) as reorder_level_kg,
        (coalesce(s.kg, 0::bigint) <= coalesce(mbs.reorder_level_kg, 0)) as is_low
   from public.branches b
   cross join public.materials m
   left join public.material_branch_settings mbs on mbs.material_id = m.id and mbs.branch_id = b.id
   left join lateral (select sum(x.qty_kg)::bigint as kg from public.stock_moves x
                       where x.branch_id = b.id and x.material_id = m.id) s on true
  where m.is_active and b.kind = 'mill'::branch_kind
    and ((select public.auth_all_branches()) or (b.id = (select public.auth_branch()) and (select public.auth_is_active())))
    and ((select public.auth_role()) = any (array['owner'::app_role, 'storekeeper'::app_role, 'sales_clerk'::app_role,
                                                   'gate_clerk'::app_role, 'production_operator'::app_role])
         or ((select public.auth_role()) = 'accountant'::app_role
             and ((select public.auth_has_permission('stock'::app_permission)) or (select public.auth_has_permission('mill'::app_permission)))));

-- stock_by_lot, mill_stock_by_product (security_invoker: stock_moves policies apply) and stock_value
-- (reports tick): add up in bigint, clamp what is shown.
create or replace view public.stock_by_lot with (security_invoker = true) as
 select id as lot_id, branch_id, product_id, lot_no, batch_no, received_on, bags_initial, cost_per_bag_minor, currency,
        least(greatest(coalesce((select sum(m.qty_bags)::bigint from public.stock_moves m where m.lot_id = l.id), 0::bigint),
                       -2147483648), 2147483647)::integer as bags
   from public.finished_lots l;

create or replace view public.mill_stock_by_product with (security_invoker = true) as
 select l.branch_id, l.product_id, p.name, p.bag_size_kg,
        least(greatest(sum(s.bags), -2147483648), 2147483647)::integer as bags
   from public.finished_lots l
   join public.products p on p.id = l.product_id
   join lateral (select coalesce(sum(m.qty_bags), 0)::bigint as bags from public.stock_moves m where m.lot_id = l.id) s on true
   join public.branches b on b.id = l.branch_id and b.kind = 'mill'::branch_kind
  group by l.branch_id, l.product_id, p.name, p.bag_size_kg;

create or replace view public.stock_value as
 select l.branch_id, l.product_id, p.name as product_name, p.bag_size_kg, l.currency,
        least(greatest(sum(s.bags), -2147483648), 2147483647)::integer as bags,
        (sum(s.bags * l.cost_per_bag_minor))::bigint as value_minor
   from public.finished_lots l
   join public.products p on p.id = l.product_id
   join lateral (select coalesce(sum(m.qty_bags), 0)::bigint as bags from public.stock_moves m where m.lot_id = l.id) s on true
  where public.can_report(l.branch_id)
  group by l.branch_id, l.product_id, p.name, p.bag_size_kg, l.currency;

-- ===== 2. bag limits =====

do $$
declare c record;
begin
  for c in select * from (values
    ('receipt_lines', 'bags_expected'), ('receipt_lines', 'bags_received'),
    ('finished_lots', 'bags_initial'), ('stock_counts', 'counted_bags')) as t(tbl, col)
  loop
    if not exists (select 1 from pg_constraint where conname = c.tbl || '_' || c.col || '_max') then
      execute format('alter table public.%I add constraint %I check (%I <= 100000) not valid',
                     c.tbl, c.tbl || '_' || c.col || '_max', c.col);
    end if;
  end loop;
end $$;

-- ===== 3. "+ Add stock": header and lines in one step, once per request key =====
-- p_lines: [{"product_id": "...", "bags": 12}, ...]. A second call with the same key returns the
-- same receipt and creates nothing; a bad line leaves no empty draft behind.
create or replace function public.create_opening_receipt(p_branch uuid, p_lines jsonb, p_request uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v jsonb; v_row jsonb; v_receipt uuid; v_currency text;
begin
  perform public.require_role(array['owner','storekeeper']::public.app_role[], p_branch);
  if p_request is not null then
    v := public._claim_request(p_request, 'opening_receipt');
    if v is not null then return (v ->> 'id')::uuid; end if;
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'type the number of bags for at least one product';
  end if;
  for v_row in select * from jsonb_array_elements(p_lines) loop
    if coalesce(v_row ->> 'bags', '') !~ '^[0-9]{1,6}$' or (v_row ->> 'bags')::int not between 1 and 100000 then
      raise exception 'bags must be a whole number from 1 to 100000';
    end if;
    if not exists (select 1 from public.products where id::text = v_row ->> 'product_id' and is_active) then
      raise exception 'unknown product';
    end if;
  end loop;
  select currency into v_currency from public.branches where id = p_branch;
  insert into public.receipts (branch_id, truck_plate, from_location, received_on, note, source)
  values (p_branch, 'IN STORE', 'Counted in store', current_date, 'Stock in the store, typed by hand', 'manual')
  returning id into v_receipt;
  insert into public.receipt_lines (receipt_id, branch_id, product_id, bags_expected, bags_received, cost_per_bag_minor, currency)
  select v_receipt, p_branch, (r ->> 'product_id')::uuid, (r ->> 'bags')::int, (r ->> 'bags')::int, 0, v_currency
    from jsonb_array_elements(p_lines) r;
  if p_request is not null then perform public._finish_request(p_request, jsonb_build_object('id', v_receipt)); end if;
  return v_receipt;
end $$;
revoke all on function public.create_opening_receipt(uuid, jsonb, uuid) from public, anon;
grant execute on function public.create_opening_receipt(uuid, jsonb, uuid) to authenticated, service_role;
