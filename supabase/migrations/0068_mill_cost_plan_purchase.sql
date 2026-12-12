-- 0068 Mill planning for Nairobi (KES): cost per bag today (D1), production plan from orders (D2),
-- purchase suggestions (D4), and "days left" on the stock page.
--
-- The arithmetic lives in lib/mill-plan.ts (unit tested). The database only hands over the inputs,
-- each through a function that checks role and branch itself (security definer, like the other
-- posting and report functions), so a user never sees another branch's numbers.
--
-- * raw_price_overrides: the owner may type a price per kg for a raw material when the last
--   intake price is wrong or old. One row per branch and material; clearing deletes it. Audited.
-- * mill_plan_settings: per mill branch, the margin alert threshold (whole percent) and the number
--   of days a purchase should cover (default 14). Owner only. Audited.
-- * product_margin_alerts: optional threshold per product that replaces the branch one. Audited.
-- * mill_raw_prices(branch): price per kg per material: the override, else the latest accepted
--   delivery. Owner, storekeeper, accountant with the mill tick.
-- * mill_open_demand(branch): bags per product in open orders (not cancelled, not yet dispatched).
--   Totals only: no customer, no price. Owner, storekeeper, production operator, accountant (mill).
-- * mill_raw_usage(branch, days): kg each raw material lost to production in the last N days.
-- * mill_supplier_offers(branch): per material and supplier the latest price seen (accepted
--   delivery or price list, last 180 days) and the usual days from supplier notice to arrival.
-- * product_sold_recent(branch, days): bags that left the store on dispatches in the last N days,
--   minus returns. Used for "days left" on /stock.
-- Nothing here writes stock or money; no existing table or function is changed.

-- ------------------------------------------------------------------------------------ tables
create table public.raw_price_overrides (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  raw_material_id uuid not null references public.materials(id),
  price_per_kg_minor bigint not null check (price_per_kg_minor >= 0 and price_per_kg_minor <= 100000000),
  currency text not null check (currency in ('USD', 'KES')),
  set_at timestamptz not null default now(),
  set_by uuid default auth.uid(),
  unique (branch_id, raw_material_id)
);

create table public.mill_plan_settings (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null unique references public.branches(id),
  margin_alert_pct int not null default 15 check (margin_alert_pct between -100 and 100),
  cover_days int not null default 14 check (cover_days between 1 and 365),
  set_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);

create table public.product_margin_alerts (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  product_id uuid not null references public.products(id),
  margin_alert_pct int not null check (margin_alert_pct between -100 and 100),
  set_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  unique (branch_id, product_id)
);

alter table public.raw_price_overrides enable row level security;
alter table public.mill_plan_settings enable row level security;
alter table public.product_margin_alerts enable row level security;

-- read: owner and storekeeper of the branch, or an accountant with the mill tick; plan settings
-- also the production operator (cover days are not secret). Writes only through the functions.
create policy raw_price_overrides_read on public.raw_price_overrides for select to authenticated
  using (((select public.auth_all_branches()) or (branch_id = (select public.auth_branch()) and (select public.auth_is_active())))
         and ((select public.auth_role()) = any (array['owner'::app_role, 'storekeeper'::app_role])
              or ((select public.auth_role()) = 'accountant'::app_role and (select public.auth_has_permission('mill'::app_permission)))));
create policy mill_plan_settings_read on public.mill_plan_settings for select to authenticated
  using (((select public.auth_all_branches()) or (branch_id = (select public.auth_branch()) and (select public.auth_is_active())))
         and ((select public.auth_role()) = any (array['owner'::app_role, 'storekeeper'::app_role, 'production_operator'::app_role])
              or ((select public.auth_role()) = 'accountant'::app_role and (select public.auth_has_permission('mill'::app_permission)))));
create policy product_margin_alerts_read on public.product_margin_alerts for select to authenticated
  using (((select public.auth_all_branches()) or (branch_id = (select public.auth_branch()) and (select public.auth_is_active())))
         and ((select public.auth_role()) = 'owner'::app_role
              or ((select public.auth_role()) = 'accountant'::app_role and (select public.auth_has_permission('mill'::app_permission)))));

revoke all on public.raw_price_overrides, public.mill_plan_settings, public.product_margin_alerts from anon;
revoke insert, update, delete, truncate on public.raw_price_overrides, public.mill_plan_settings,
  public.product_margin_alerts from authenticated;
grant select on public.raw_price_overrides, public.mill_plan_settings, public.product_margin_alerts to authenticated;

create trigger audit after insert or update or delete on public.raw_price_overrides
  for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.mill_plan_settings
  for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.product_margin_alerts
  for each row execute function public.audit_row();

-- ------------------------------------------------------------------------------------ guard
-- Raise unless the branch is a mill and the caller holds one of the roles there (or is an
-- accountant with the mill tick when p_accountant).
create or replace function public._mill_plan_guard(p_branch uuid, p_roles public.app_role[], p_accountant boolean)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.branches where id = p_branch and kind = 'mill') then
    raise exception 'not a mill branch' using errcode = 'P0001';
  end if;
  if not (public.auth_can(p_roles, p_branch) or (p_accountant and public.auth_accountant_can('mill', p_branch))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
end $$;
revoke execute on function public._mill_plan_guard(uuid, public.app_role[], boolean) from public, anon, authenticated;

-- ------------------------------------------------------------------------------------ writes
create or replace function public.set_raw_price_override(p_branch uuid, p_material uuid, p_price_per_kg_minor bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._mill_plan_guard(p_branch, array['owner']::public.app_role[], false);
  if not exists (select 1 from public.materials where id = p_material) then
    raise exception 'raw material not found' using errcode = 'P0001';
  end if;
  if p_price_per_kg_minor is null then
    delete from public.raw_price_overrides where branch_id = p_branch and raw_material_id = p_material;
    return;
  end if;
  if p_price_per_kg_minor < 0 or p_price_per_kg_minor > 100000000 then
    raise exception 'type a price per kg from 0' using errcode = 'P0001';
  end if;
  insert into public.raw_price_overrides as o (branch_id, raw_material_id, price_per_kg_minor, currency)
  values (p_branch, p_material, p_price_per_kg_minor, (select currency from public.branches where id = p_branch))
  on conflict (branch_id, raw_material_id) do update
    set price_per_kg_minor = excluded.price_per_kg_minor, currency = excluded.currency, set_at = now(), set_by = auth.uid();
end $$;

create or replace function public.set_mill_plan_settings(p_branch uuid, p_margin_alert_pct int, p_cover_days int)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._mill_plan_guard(p_branch, array['owner']::public.app_role[], false);
  if p_margin_alert_pct is null or p_margin_alert_pct not between -100 and 100 then
    raise exception 'the margin alert is a percent from -100 to 100' using errcode = 'P0001';
  end if;
  if p_cover_days is null or p_cover_days not between 1 and 365 then
    raise exception 'days to cover is from 1 to 365' using errcode = 'P0001';
  end if;
  insert into public.mill_plan_settings as s (branch_id, margin_alert_pct, cover_days)
  values (p_branch, p_margin_alert_pct, p_cover_days)
  on conflict (branch_id) do update
    set margin_alert_pct = excluded.margin_alert_pct, cover_days = excluded.cover_days, set_by = auth.uid(), updated_at = now();
end $$;

create or replace function public.set_product_margin_alert(p_branch uuid, p_product uuid, p_margin_alert_pct int)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._mill_plan_guard(p_branch, array['owner']::public.app_role[], false);
  if not exists (select 1 from public.products where id = p_product) then
    raise exception 'product not found' using errcode = 'P0001';
  end if;
  if p_margin_alert_pct is null then
    delete from public.product_margin_alerts where branch_id = p_branch and product_id = p_product;
    return;
  end if;
  if p_margin_alert_pct not between -100 and 100 then
    raise exception 'the margin alert is a percent from -100 to 100' using errcode = 'P0001';
  end if;
  insert into public.product_margin_alerts as a (branch_id, product_id, margin_alert_pct)
  values (p_branch, p_product, p_margin_alert_pct)
  on conflict (branch_id, product_id) do update
    set margin_alert_pct = excluded.margin_alert_pct, set_by = auth.uid(), updated_at = now();
end $$;

-- ------------------------------------------------------------------------------------ reads
create or replace function public.mill_raw_prices(p_branch uuid)
returns table (material_id uuid, price_per_kg_minor bigint, currency text, source text, priced_on date)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._mill_plan_guard(p_branch, array['owner', 'storekeeper']::public.app_role[], true);
  return query
  select m.id,
         coalesce(o.price_per_kg_minor, d.price_per_kg_minor),
         coalesce(o.currency, d.currency),
         case when o.id is not null then 'override' when d.price_per_kg_minor is not null then 'intake' end,
         coalesce(o.set_at::date, d.received_on)
    from public.materials m
    left join public.raw_price_overrides o on o.raw_material_id = m.id and o.branch_id = p_branch
    left join lateral (
      select x.price_per_kg_minor, x.currency, x.received_on from public.deliveries x
       where x.branch_id = p_branch and x.material_id = m.id and x.status = 'accepted' and x.price_per_kg_minor is not null
       order by x.received_on desc, x.decided_at desc nulls last, x.created_at desc
       limit 1) d on true
   where m.is_active or o.id is not null;
end $$;

create or replace function public.mill_open_demand(p_branch uuid)
returns table (product_id uuid, bags bigint, orders int)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._mill_plan_guard(p_branch, array['owner', 'storekeeper', 'production_operator']::public.app_role[], true);
  return query
  select ol.product_id, sum(ol.bags)::bigint, count(distinct o.id)::int
    from public.orders o
    join public.order_lines ol on ol.order_id = o.id
   where o.branch_id = p_branch and o.status in ('new', 'confirmed')
     and not exists (select 1 from public.dispatches d where d.order_id = o.id)
   group by ol.product_id;
end $$;

create or replace function public.mill_raw_usage(p_branch uuid, p_days int default 30)
returns table (material_id uuid, used_kg bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._mill_plan_guard(p_branch, array['owner', 'storekeeper', 'production_operator']::public.app_role[], true);
  if p_days is null or p_days not between 1 and 366 then raise exception 'days from 1 to 366' using errcode = 'P0001'; end if;
  return query
  select x.material_id, (-sum(x.qty_kg))::bigint
    from public.stock_moves x
   where x.branch_id = p_branch and x.item_type = 'raw' and x.reason = 'consume'
     and x.at >= now() - make_interval(days => p_days)
   group by x.material_id;
end $$;

create or replace function public.mill_supplier_offers(p_branch uuid)
returns table (material_id uuid, supplier_id uuid, supplier text, price_per_kg_minor bigint, currency text,
               priced_on date, source text, lead_days numeric, notices int)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._mill_plan_guard(p_branch, array['owner', 'storekeeper']::public.app_role[], true);
  return query
  with seen as (
    select d.material_id, d.supplier_id, d.price_per_kg_minor as price, d.currency, d.received_on as day,
           'intake'::text as src, d.created_at as at
      from public.deliveries d
     where d.branch_id = p_branch and d.status = 'accepted' and d.price_per_kg_minor is not null
       and d.received_on >= current_date - 180
    union all
    select p.material_id, p.supplier_id, p.price_per_kg_minor, p.currency, p.valid_from::date, 'price list', p.created_at
      from public.supplier_prices p
     where p.branch_id = p_branch and p.valid_from <= now() and p.valid_from >= now() - interval '180 days'
  ), latest as (
    select distinct on (s.material_id, s.supplier_id) s.*
      from seen s order by s.material_id, s.supplier_id, s.day desc, s.at desc
  ), lead as (
    select n.material_id, n.supplier_id,
           percentile_cont(0.5) within group (order by greatest(d.received_on - n.created_at::date, 0)) as days,
           count(*)::int as n
      from public.supplier_notices n join public.deliveries d on d.id = n.delivery_id
     where n.branch_id = p_branch and n.status = 'received' and n.created_at >= now() - interval '365 days'
     group by n.material_id, n.supplier_id
  )
  select l.material_id, l.supplier_id, s.name, l.price, l.currency, l.day, l.src,
         round(ld.days::numeric, 1), coalesce(ld.n, 0)
    from latest l
    join public.suppliers s on s.id = l.supplier_id and s.is_active
    left join lead ld on ld.material_id = l.material_id and ld.supplier_id = l.supplier_id;
end $$;

create or replace function public.product_sold_recent(p_branch uuid, p_days int default 30)
returns table (product_id uuid, bags bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.auth_can(array['owner', 'storekeeper', 'sales_clerk', 'production_operator']::public.app_role[], p_branch)
          or public.auth_accountant_can('stock', p_branch) or public.auth_accountant_can('mill', p_branch)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_days is null or p_days not between 1 and 366 then raise exception 'days from 1 to 366' using errcode = 'P0001'; end if;
  return query
  select m.product_id, greatest(-sum(m.qty_bags), 0)::bigint
    from public.stock_moves m
   where m.branch_id = p_branch and m.item_type = 'finished' and m.reason in ('dispatch', 'return')
     and m.at >= now() - make_interval(days => p_days)
   group by m.product_id;
end $$;

revoke execute on function public.set_raw_price_override(uuid, uuid, bigint),
  public.set_mill_plan_settings(uuid, int, int), public.set_product_margin_alert(uuid, uuid, int),
  public.mill_raw_prices(uuid), public.mill_open_demand(uuid), public.mill_raw_usage(uuid, int),
  public.mill_supplier_offers(uuid), public.product_sold_recent(uuid, int) from public, anon;
grant execute on function public.set_raw_price_override(uuid, uuid, bigint),
  public.set_mill_plan_settings(uuid, int, int), public.set_product_margin_alert(uuid, uuid, int),
  public.mill_raw_prices(uuid), public.mill_open_demand(uuid), public.mill_raw_usage(uuid, int),
  public.mill_supplier_offers(uuid), public.product_sold_recent(uuid, int) to authenticated;
