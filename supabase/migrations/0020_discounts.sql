-- Discounts when selling. Each order line keeps the list price it was sold from;
-- staff may sell a line below that price (never above), on the counter, on a new
-- WhatsApp order, or on a new/confirmed order that came from a link or the web shop.
-- Customers on public links can never set a price.

alter table public.order_lines add column list_price_minor bigint;
update public.order_lines set list_price_minor = unit_price_minor where list_price_minor is null;
alter table public.order_lines alter column list_price_minor set not null;
alter table public.order_lines add constraint order_lines_discount_only check (unit_price_minor <= list_price_minor);

create or replace function public._create_order(
  p_branch uuid, p_customer uuid, p_channel public.order_channel, p_lines jsonb,
  p_note text, p_staff uuid, p_created_by uuid
) returns uuid language plpgsql security definer set search_path = public as $$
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

  insert into public.orders (branch_id, number, customer_id, channel, currency, sold_by_staff_id, note, created_by)
  values (p_branch, public.next_doc_number(p_branch, 'ORD'), p_customer, p_channel, v_currency,
          p_staff, nullif(trim(p_note), ''), p_created_by)
  returning id into v_order;

  for v_line in
    select (l ->> 'product_id')::uuid as product_id, sum((l ->> 'bags')::int) as bags,
           -- a price typed by staff (counter / WhatsApp order); ignored on link and web shop orders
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
revoke execute on function public._create_order(uuid, uuid, public.order_channel, jsonb, text, uuid, uuid)
  from public, anon, authenticated;

-- Give a discount on one line of an order that is not dispatched yet.
create or replace function public.set_line_price(p_line uuid, p_price_minor bigint) returns void
language plpgsql security definer set search_path = public as $$
declare v_l public.order_lines; v_status public.order_status;
begin
  select * into v_l from public.order_lines where id = p_line for update;
  if v_l.id is null then raise exception 'order line not found'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_l.branch_id);
  select status into v_status from public.orders where id = v_l.order_id for update;
  if v_status not in ('new', 'confirmed') then raise exception 'price can only change before dispatch'; end if;
  if p_price_minor is null or p_price_minor < 0 then raise exception 'price must be 0 or more'; end if;
  if p_price_minor > v_l.list_price_minor then raise exception 'price cannot be above the list price'; end if;
  update public.order_lines set unit_price_minor = p_price_minor where id = p_line;
end $$;
revoke execute on function public.set_line_price(uuid, bigint) from public, anon;
grant execute on function public.set_line_price(uuid, bigint) to authenticated;
