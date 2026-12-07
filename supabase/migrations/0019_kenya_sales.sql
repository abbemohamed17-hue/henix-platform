-- Phase 7: selling in Kenya. The mill branch (Ngong) sells finished feed through the same
-- orders, counter, dispatch, invoices and payments as Mogadishu, in KES.
-- Only change needed in the database: the stock-by-product view also covers mill branches.
-- Raw material moves have no product, so they never show up here.
create or replace view public.stock_by_product with (security_invoker = true) as
select b.id as branch_id, p.id as product_id, p.name, p.name_so, p.bag_size_kg,
       coalesce(s.bags, 0)::int as bags,
       coalesce(pbs.reorder_level_bags, 0) as reorder_level_bags,
       coalesce(s.bags, 0) <= coalesce(pbs.reorder_level_bags, 0) as is_low
from public.branches b
cross join public.products p
left join public.product_branch_settings pbs on pbs.product_id = p.id and pbs.branch_id = b.id
left join lateral (
  select sum(m.qty_bags) as bags from public.stock_moves m
  where m.branch_id = b.id and m.product_id = p.id) s on true
where p.is_active and b.kind in ('sales', 'mill') and coalesce(pbs.is_sold_here, true)
  and public.auth_in_branch(b.id);
