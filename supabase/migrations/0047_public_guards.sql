-- Public order guards (quality pass 3).
-- 1. A public (link) order is capped at 5000 bags in total, whatever the lines look like; repeating one
--    product 30 times used to get around the 5000 per line check.
-- 2. public_* functions are for the service key only: no logged-in user may call them over REST.
-- 3. The Walk-in customer cannot be deactivated, lose its walk-in flag or get a credit limit.
-- 4. Delivery runs: no void invoices; the note and receiver fit the table checks.
-- 5. The order link only returns the branch WhatsApp number when WhatsApp is switched on.
-- 6. A counter sale with a total of 0 posts no payment.

-- 1 ---------------------------------------------------------------------------------------------
create or replace function public._create_order(
  p_branch uuid, p_customer uuid, p_channel public.order_channel, p_lines jsonb, p_note text,
  p_staff uuid, p_created_by uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_order uuid;
  v_currency text;
  v_line record;
  v_price record;
  v_unit bigint;
  v_count int := 0;
begin
  select currency into v_currency from public.branches where id = p_branch and is_active;
  if v_currency is null then raise exception 'branch not active'; end if;
  if not exists (select 1 from public.customers where id = p_customer and branch_id = p_branch and is_active) then
    raise exception 'customer not found in this branch';
  end if;
  if p_staff is null then raise exception 'order needs the staff member who sold it'; end if;
  if jsonb_typeof(p_lines) <> 'array' then raise exception 'lines must be a list'; end if;

  -- public orders (order link, web shop, customer page): the whole order is at most 5000 bags
  if p_channel = 'link' and (
       select coalesce(sum((l ->> 'bags')::int), 0)
         from jsonb_array_elements(p_lines) l
        where coalesce(l ->> 'bags', '') ~ '^[0-9]{1,9}$') > 5000 then
    raise exception 'bags must be a whole number' using errcode = 'P0001';
  end if;

  insert into public.orders (branch_id, number, customer_id, channel, currency, sold_by_staff_id, note, created_by)
  values (p_branch, public.next_doc_number(p_branch, 'ORD'), p_customer, p_channel, v_currency,
          p_staff, nullif(trim(p_note), ''), p_created_by)
  returning id into v_order;

  for v_line in
    select (l ->> 'product_id')::uuid as product_id, sum((l ->> 'bags')::int) as bags,
           min(case when coalesce(l ->> 'unit_price_minor', '') ~ '^[0-9]+$' then (l ->> 'unit_price_minor')::bigint end) as typed
    from jsonb_array_elements(p_lines) l
    where coalesce(l ->> 'bags', '') ~ '^[0-9]+$' and (l ->> 'bags')::int > 0
    group by 1 loop
    select cp.price_minor, cp.currency into v_price from public.current_prices cp
      join public.products p on p.id = cp.product_id and p.is_active
     where cp.product_id = v_line.product_id and cp.branch_id = p_branch;
    if v_price.price_minor is null then raise exception 'product has no price in this branch'; end if;
    v_unit := v_price.price_minor;
    if p_channel in ('counter', 'whatsapp') and v_line.typed is not null then
      if v_line.typed > v_price.price_minor then raise exception 'price cannot be above the list price'; end if;
      v_unit := v_line.typed;
    end if;
    insert into public.order_lines (order_id, branch_id, product_id, bags, unit_price_minor, list_price_minor, currency)
    values (v_order, p_branch, v_line.product_id, v_line.bags, v_unit, v_price.price_minor, v_price.currency);
    v_count := v_count + 1;
  end loop;
  if v_count = 0 then raise exception 'order has no bags'; end if;
  return v_order;
end $$;
revoke execute on function public._create_order(uuid, uuid, public.order_channel, jsonb, text, uuid, uuid) from public, anon, authenticated;

-- 2 ---------------------------------------------------------------------------------------------
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'public\_%' loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- 3 ---------------------------------------------------------------------------------------------
create or replace function public._guard_walk_in() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.is_walk_in and new.credit_limit_minor is not null then
      raise exception 'the walk-in customer cannot have a credit limit' using errcode = 'P0001';
    end if;
  elsif old.is_walk_in then
    if not new.is_walk_in then raise exception 'the walk-in customer must stay the walk-in customer' using errcode = 'P0001'; end if;
    if not new.is_active then raise exception 'the walk-in customer cannot be deactivated' using errcode = 'P0001'; end if;
    if new.credit_limit_minor is not null then raise exception 'the walk-in customer cannot have a credit limit' using errcode = 'P0001'; end if;
    if new.branch_id <> old.branch_id then raise exception 'the walk-in customer cannot move branch' using errcode = 'P0001'; end if;
  end if;
  return new;
end $$;
revoke execute on function public._guard_walk_in() from public, anon, authenticated;
drop trigger if exists customers_guard_walk_in on public.customers;
create trigger customers_guard_walk_in before insert or update on public.customers
  for each row execute function public._guard_walk_in();

-- 4 ---------------------------------------------------------------------------------------------
create or replace function public.plan_delivery_run(p_vehicle uuid, p_driver_no text, p_dispatches uuid[], p_date date default null, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_v public.vehicles; v_run uuid; v_driver uuid; d uuid; i int := 0;
begin
  select * into v_v from public.vehicles where id = p_vehicle and is_active;
  if v_v.id is null then raise exception 'vehicle not found' using errcode = 'P0001'; end if;
  if not public.auth_fleet(v_v.branch_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if coalesce(array_length(p_dispatches, 1), 0) = 0 then raise exception 'pick at least one delivery' using errcode = 'P0001'; end if;
  if coalesce(trim(p_driver_no), '') <> '' then v_driver := public.staff_by_no(v_v.branch_id, p_driver_no); end if;
  insert into public.delivery_runs (branch_id, vehicle_id, driver_staff_id, run_date, note)
  values (v_v.branch_id, v_v.id, v_driver, coalesce(p_date, public.local_today()), nullif(left(trim(coalesce(p_note, '')), 300), ''))
  returning id into v_run;
  foreach d in array p_dispatches loop
    i := i + 1;
    if not exists (select 1 from public.dispatches where id = d and branch_id = v_v.branch_id) then
      raise exception 'delivery note not found in this branch' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.invoices inv where inv.dispatch_id = d and public.invoice_is_void(inv.id)) then
      raise exception 'this delivery note belongs to a cancelled invoice' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.delivery_stops where dispatch_id = d) then
      raise exception 'a delivery note is already on a run' using errcode = 'P0001';
    end if;
    insert into public.delivery_stops (branch_id, run_id, dispatch_id, seq) values (v_v.branch_id, v_run, d, i);
  end loop;
  update public.dispatches set vehicle_plate = v_v.plate,
         driver_name = coalesce((select full_name from public.staff where id = v_driver), driver_name),
         driver_phone = coalesce((select phone from public.staff where id = v_driver), driver_phone)
   where id = any(p_dispatches);
  return v_run;
end $$;

create or replace function public.close_delivery_stop(p_stop uuid, p_ok boolean, p_received_by text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare s public.delivery_stops; v_run public.delivery_runs;
begin
  select * into s from public.delivery_stops where id = p_stop for update;
  if s.id is null or not public.auth_fleet(s.branch_id) then
    raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v_run from public.delivery_runs where id = s.run_id;
  if v_run.status = 'planned' then raise exception 'start the run first' using errcode = 'P0001'; end if;
  if s.status <> 'pending' then raise exception 'this stop is already closed' using errcode = 'P0001'; end if;
  if p_ok and coalesce(trim(p_received_by), '') = '' then raise exception 'write who received the goods' using errcode = 'P0001'; end if;
  if not p_ok and coalesce(trim(p_note), '') = '' then raise exception 'write why it was not delivered' using errcode = 'P0001'; end if;
  if p_ok and exists (select 1 from public.invoices inv where inv.dispatch_id = s.dispatch_id and public.invoice_is_void(inv.id)) then
    raise exception 'this delivery note belongs to a cancelled invoice' using errcode = 'P0001';
  end if;
  update public.delivery_stops set status = case when p_ok then 'delivered' else 'failed' end,
         received_by = nullif(left(trim(coalesce(p_received_by, '')), 80), ''),
         note = nullif(left(trim(coalesce(p_note, '')), 300), ''),
         closed_at = now(), closed_by = auth.uid()
   where id = p_stop;
  if not exists (select 1 from public.delivery_stops where run_id = s.run_id and status = 'pending') then
    update public.delivery_runs set status = 'done', finished_at = now() where id = s.run_id;
  end if;
end $$;

-- 5 ---------------------------------------------------------------------------------------------
create or replace function public.public_order_link(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_link public.order_links; v_branch public.branches; v_wa text;
begin
  if p_token is null or length(p_token) < 40 then return null; end if;
  select * into v_link from public.order_links where token = p_token;
  if v_link.id is null then return null; end if;
  select * into v_branch from public.branches where id = v_link.branch_id;
  v_wa := case when v_branch.whatsapp_enabled then nullif(trim(v_branch.whatsapp_number), '') end;

  if v_link.revoked_at is not null or v_link.expires_at <= now() then
    return jsonb_build_object('state', 'expired',
      'branch', jsonb_build_object('name', v_branch.name, 'whatsapp', v_wa));
  end if;

  if v_link.order_id is not null then
    return jsonb_build_object('state', 'ordered',
      'branch', jsonb_build_object('name', v_branch.name, 'whatsapp', v_wa, 'currency', v_branch.currency),
      'order', public._public_order(v_link.order_id));
  end if;

  return jsonb_build_object('state', 'open',
    'branch', jsonb_build_object('name', v_branch.name, 'whatsapp', v_wa, 'currency', v_branch.currency),
    'customer_name', (select name from public.customers where id = v_link.customer_id),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', sa.product_id, 'name', sa.name, 'name_so', sa.name_so, 'bag_size_kg', sa.bag_size_kg,
        'price_minor', cp.price_minor, 'currency', cp.currency,
        'stock', case when sa.available_bags <= 0 then 'out'
                      when sa.available_bags <= sa.reorder_level_bags then 'low' else 'in' end)
        order by sa.name)
      from (select s.branch_id, s.product_id, s.name, s.name_so, s.bag_size_kg, s.reorder_level_bags,
                   s.bags - coalesce((select sum(ol.bags) from public.order_lines ol join public.orders o on o.id = ol.order_id
                                       where o.branch_id = s.branch_id and ol.product_id = s.product_id and o.status = 'confirmed'
                                         and not exists (select 1 from public.dispatches d where d.order_id = o.id)), 0) as available_bags
            from (select p.id as product_id, v_link.branch_id as branch_id, p.name, p.name_so, p.bag_size_kg,
                         coalesce(pbs.reorder_level_bags, 0) as reorder_level_bags,
                         coalesce((select sum(m.qty_bags) from public.stock_moves m
                                   where m.branch_id = v_link.branch_id and m.product_id = p.id), 0) as bags
                  from public.products p
                  left join public.product_branch_settings pbs on pbs.product_id = p.id and pbs.branch_id = v_link.branch_id
                  where p.is_active and coalesce(pbs.is_sold_here, true)) s) sa
      join public.current_prices cp on cp.product_id = sa.product_id and cp.branch_id = sa.branch_id), '[]'::jsonb));
end $$;
revoke execute on function public.public_order_link(text) from public, anon, authenticated;
grant execute on function public.public_order_link(text) to service_role;

-- 6 ---------------------------------------------------------------------------------------------
create or replace function public.post_counter_sale(p_branch uuid, p_lines jsonb, p_customer uuid default null,
  p_method public.payment_method default 'cash', p_reference text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_customer uuid;
  v_order uuid;
  v_dispatch uuid;
  v_invoice public.invoices;
  v_payment uuid;
  v_short text;
begin
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], p_branch);
  if p_customer is null then
    if p_method is null then raise exception 'a walk-in customer cannot buy on credit'; end if;
    v_customer := public.walk_in_customer(p_branch);
  else
    v_customer := p_customer;
  end if;

  perform pg_advisory_xact_lock(hashtext('stock:' || p_branch::text));
  v_order := public._create_order(p_branch, v_customer, 'counter', p_lines, null, public.auth_staff_id(), auth.uid());

  select string_agg(p.name, ', ') into v_short
  from public.order_lines ol join public.products p on p.id = ol.product_id
  left join public.stock_available sa on sa.branch_id = p_branch and sa.product_id = ol.product_id
  where ol.order_id = v_order and coalesce(sa.available_bags, 0) < ol.bags;
  if v_short is not null then raise exception 'not enough stock: %', v_short using errcode = 'P0001'; end if;

  if p_method is null then perform public._check_credit(v_customer, public.order_total(v_order)); end if;

  update public.orders set status = 'confirmed', confirmed_at = now() where id = v_order;
  v_dispatch := public._dispatch(v_order, null, null, null, null);
  update public.orders set status = 'delivered', delivered_at = now() where id = v_order;
  select * into v_invoice from public.invoices where dispatch_id = v_dispatch;

  -- a sale with nothing to pay (total 0) has no payment row
  if p_method is not null and v_invoice.total_minor > 0 then
    v_payment := public._record_payment(p_branch, v_customer, v_invoice.id, v_invoice.total_minor,
                                        p_method, p_reference, current_date);
  end if;

  return jsonb_build_object('order_id', v_order, 'dispatch_id', v_dispatch, 'invoice_id', v_invoice.id,
                            'payment_id', v_payment, 'total_minor', v_invoice.total_minor,
                            'invoice_number', v_invoice.number);
end $$;
