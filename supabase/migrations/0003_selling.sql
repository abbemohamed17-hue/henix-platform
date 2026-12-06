-- Phase 2: customers, orders, dispatch, invoices, payments, counter sale.
-- All writes go through the posting functions; clients can only read (RLS).

create type public.order_channel as enum ('link', 'whatsapp', 'counter');
create type public.order_status as enum ('new', 'confirmed', 'loaded', 'delivered', 'paid', 'cancelled');
create type public.payment_method as enum ('cash', 'mobile_money', 'bank');

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  name text not null check (length(trim(name)) > 0),
  phone text,
  location text,
  credit_limit_minor bigint check (credit_limit_minor >= 0),
  note text,
  is_walk_in boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create index on public.customers (branch_id, name);
create unique index customers_one_walk_in on public.customers (branch_id) where is_walk_in;

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  number text not null unique,
  customer_id uuid not null references public.customers(id),
  channel public.order_channel not null,
  status public.order_status not null default 'new',
  currency text not null check (currency in ('USD', 'KES')),
  sold_by_staff_id uuid not null references public.staff(id),
  ordered_at timestamptz not null default now(),
  confirmed_at timestamptz,
  delivered_at timestamptz,
  cancelled_at timestamptz,
  note text,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index on public.orders (branch_id, status, ordered_at desc);
create index on public.orders (customer_id);

create table public.order_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id),
  branch_id uuid not null references public.branches(id),
  product_id uuid not null references public.products(id),
  bags int not null check (bags > 0),
  unit_price_minor bigint not null check (unit_price_minor >= 0),
  currency text not null check (currency in ('USD', 'KES')),
  created_at timestamptz not null default now(),
  unique (order_id, product_id)
);

create table public.dispatches (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  number text not null unique,
  order_id uuid not null unique references public.orders(id),
  dispatched_at timestamptz not null default now(),
  vehicle_plate text,
  driver_name text,
  driver_phone text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.dispatch_lines (
  id uuid primary key default gen_random_uuid(),
  dispatch_id uuid not null references public.dispatches(id),
  branch_id uuid not null references public.branches(id),
  order_line_id uuid not null references public.order_lines(id),
  lot_id uuid not null references public.finished_lots(id),
  bags int not null check (bags > 0),
  created_at timestamptz not null default now()
);
create index on public.dispatch_lines (dispatch_id);
create index on public.dispatch_lines (lot_id);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  number text not null unique,
  order_id uuid not null references public.orders(id),
  dispatch_id uuid not null unique references public.dispatches(id),
  customer_id uuid not null references public.customers(id),
  issued_on date not null default current_date,
  total_minor bigint not null check (total_minor >= 0),
  currency text not null check (currency in ('USD', 'KES')),
  pdf_path text,
  created_at timestamptz not null default now()
);
create index on public.invoices (branch_id, issued_on desc);
create index on public.invoices (customer_id);

create table public.customer_payments (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  number text not null unique,
  customer_id uuid not null references public.customers(id),
  invoice_id uuid references public.invoices(id),
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null check (currency in ('USD', 'KES')),
  method public.payment_method not null,
  reference text,
  paid_on date not null default current_date,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.customer_payments (branch_id, paid_on desc);
create index on public.customer_payments (customer_id);
create index on public.customer_payments (invoice_id);

-- invoices and payments are never edited or deleted (pdf_path may be filled in once)
create or replace function public.invoice_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'invoices cannot be deleted' using errcode = '42501'; end if;
  if (to_jsonb(new) - 'pdf_path') <> (to_jsonb(old) - 'pdf_path') then
    raise exception 'invoices cannot be edited' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger invoices_guard before update or delete on public.invoices
  for each row execute function public.invoice_guard();
create trigger payments_append_only before update or delete on public.customer_payments
  for each row execute function public.forbid_change();
create trigger dispatch_lines_append_only before update or delete on public.dispatch_lines
  for each row execute function public.forbid_change();

-- ---------------------------------------------------------------- views
-- Bags on confirmed orders not yet dispatched are reserved.
create view public.stock_available with (security_invoker = true) as
select s.branch_id, s.product_id, s.name, s.name_so, s.bag_size_kg, s.bags, s.reorder_level_bags, s.is_low,
       coalesce(r.reserved, 0)::int as reserved_bags,
       (s.bags - coalesce(r.reserved, 0))::int as available_bags
from public.stock_by_product s
left join lateral (
  select sum(ol.bags) as reserved
  from public.order_lines ol join public.orders o on o.id = ol.order_id
  where o.branch_id = s.branch_id and ol.product_id = s.product_id
    and o.status = 'confirmed'
    and not exists (select 1 from public.dispatches d where d.order_id = o.id)) r on true;

-- Balance = invoices minus payments. Never stored.
create view public.customer_balances as
select c.id as customer_id, c.branch_id, c.name, c.phone, c.location, c.credit_limit_minor,
       b.currency,
       coalesce(i.total, 0)::bigint as invoiced_minor,
       coalesce(p.total, 0)::bigint as paid_minor,
       (coalesce(i.total, 0) - coalesce(p.total, 0))::bigint as balance_minor
from public.customers c
join public.branches b on b.id = c.branch_id
left join lateral (select sum(total_minor) total from public.invoices where customer_id = c.id) i on true
left join lateral (select sum(amount_minor) total from public.customer_payments where customer_id = c.id) p on true
where public.auth_can(array['owner','sales_clerk']::public.app_role[], c.branch_id)
   or public.auth_accountant_can('customer_balances', c.branch_id);

create view public.invoice_status as
select i.id as invoice_id, i.branch_id, i.number, i.order_id, i.customer_id, i.issued_on,
       i.total_minor, i.currency,
       coalesce(p.paid, 0)::bigint as paid_minor,
       (i.total_minor - coalesce(p.paid, 0))::bigint as open_minor
from public.invoices i
left join lateral (select sum(amount_minor) paid from public.customer_payments where invoice_id = i.id) p on true
where public.auth_can(array['owner','sales_clerk']::public.app_role[], i.branch_id)
   or public.auth_accountant_can('invoices', i.branch_id);

-- ---------------------------------------------------------------- helpers
create or replace function public.walk_in_customer(p_branch uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  select id into v_id from public.customers where branch_id = p_branch and is_walk_in;
  if v_id is null then
    insert into public.customers (branch_id, name, is_walk_in) values (p_branch, 'Walk-in', true)
    on conflict do nothing returning id into v_id;
    if v_id is null then select id into v_id from public.customers where branch_id = p_branch and is_walk_in; end if;
  end if;
  return v_id;
end $$;
revoke execute on function public.walk_in_customer(uuid) from public, anon, authenticated;

-- Core order creation, no permission checks (callers check). Prices from the price list.
create or replace function public._create_order(
  p_branch uuid, p_customer uuid, p_channel public.order_channel, p_lines jsonb,
  p_note text, p_staff uuid, p_created_by uuid
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_order uuid;
  v_currency text;
  v_line record;
  v_price record;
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
    select (l ->> 'product_id')::uuid as product_id, sum((l ->> 'bags')::int) as bags
    from jsonb_array_elements(p_lines) l
    where coalesce(l ->> 'bags', '') ~ '^[0-9]+$' and (l ->> 'bags')::int > 0
    group by 1 loop
    select cp.price_minor, cp.currency into v_price from public.current_prices cp
      join public.products p on p.id = cp.product_id and p.is_active
     where cp.product_id = v_line.product_id and cp.branch_id = p_branch;
    if v_price.price_minor is null then raise exception 'product has no price in this branch'; end if;
    insert into public.order_lines (order_id, branch_id, product_id, bags, unit_price_minor, currency)
    values (v_order, p_branch, v_line.product_id, v_line.bags, v_price.price_minor, v_price.currency);
    v_count := v_count + 1;
  end loop;
  if v_count = 0 then raise exception 'order has no bags'; end if;
  return v_order;
end $$;
revoke execute on function public._create_order(uuid, uuid, public.order_channel, jsonb, text, uuid, uuid)
  from public, anon, authenticated;

create or replace function public.order_total(p_order uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(sum(bags::bigint * unit_price_minor), 0)::bigint from public.order_lines where order_id = p_order
$$;

-- Credit check: open balance + this amount must stay within the limit (if one is set).
create or replace function public._check_credit(p_customer uuid, p_amount bigint) returns void
language plpgsql security definer set search_path = public as $$
declare v_limit bigint; v_open bigint;
begin
  select credit_limit_minor into v_limit from public.customers where id = p_customer;
  if v_limit is null then return; end if;
  select coalesce((select sum(total_minor) from public.invoices where customer_id = p_customer), 0)
       - coalesce((select sum(amount_minor) from public.customer_payments where customer_id = p_customer), 0)
    into v_open;
  if v_open + p_amount > v_limit then
    raise exception 'credit limit reached for this customer' using errcode = 'P0001';
  end if;
end $$;
revoke execute on function public._check_credit(uuid, bigint) from public, anon, authenticated;

-- ---------------------------------------------------------------- staff-facing functions
create or replace function public.create_customer(
  p_branch uuid, p_name text, p_phone text default null, p_location text default null,
  p_credit_limit_minor bigint default null, p_note text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], p_branch);
  insert into public.customers (branch_id, name, phone, location, credit_limit_minor, note)
  values (p_branch, trim(p_name), nullif(trim(p_phone), ''), nullif(trim(p_location), ''), p_credit_limit_minor, p_note)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.create_order(
  p_branch uuid, p_customer uuid, p_channel public.order_channel, p_lines jsonb, p_note text default null
) returns uuid language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], p_branch);
  if p_channel = 'counter' then raise exception 'use the counter sale screen'; end if;
  return public._create_order(p_branch, p_customer, p_channel, p_lines, p_note, public.auth_staff_id(), auth.uid());
end $$;

create or replace function public.confirm_order(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders; v_short text;
begin
  select * into v_o from public.orders where id = p_order for update;
  if v_o.id is null then raise exception 'order not found'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_o.branch_id);
  if v_o.status <> 'new' then raise exception 'only a new order can be confirmed'; end if;

  -- serialise confirmations per branch so two clerks cannot reserve the same bags
  perform pg_advisory_xact_lock(hashtext('stock:' || v_o.branch_id::text));
  select string_agg(p.name, ', ') into v_short
  from public.order_lines ol
  join public.products p on p.id = ol.product_id
  left join public.stock_available sa on sa.branch_id = v_o.branch_id and sa.product_id = ol.product_id
  where ol.order_id = p_order and coalesce(sa.available_bags, 0) < ol.bags;
  if v_short is not null then raise exception 'not enough stock: %', v_short using errcode = 'P0001'; end if;

  perform public._check_credit(v_o.customer_id, public.order_total(p_order));
  update public.orders set status = 'confirmed', confirmed_at = now() where id = p_order;
end $$;

create or replace function public.cancel_order(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders;
begin
  select * into v_o from public.orders where id = p_order for update;
  if v_o.id is null then raise exception 'order not found'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_o.branch_id);
  if v_o.status not in ('new', 'confirmed') then raise exception 'a dispatched order cannot be cancelled'; end if;
  update public.orders set status = 'cancelled', cancelled_at = now() where id = p_order;
end $$;

-- Core dispatch: writes dispatch, lines, stock moves and the invoice. No permission check.
-- p_lines null = take the oldest lots first. Otherwise [{order_line_id, lot_id, bags}].
create or replace function public._dispatch(
  p_order uuid, p_vehicle text, p_driver text, p_driver_phone text, p_lines jsonb
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_o public.orders;
  v_dispatch uuid;
  v_ol record;
  v_lot record;
  v_left int;
  v_take int;
  v_bad text;
begin
  select * into v_o from public.orders where id = p_order for update;
  if v_o.status <> 'confirmed' then raise exception 'only a confirmed order can be dispatched'; end if;
  if exists (select 1 from public.dispatches where order_id = p_order) then
    raise exception 'order is already dispatched';
  end if;

  -- lock every lot of the products on this order: no two dispatches can take the same bags
  perform 1 from public.finished_lots l
   where l.branch_id = v_o.branch_id
     and l.product_id in (select product_id from public.order_lines where order_id = p_order)
   order by l.id for update;

  insert into public.dispatches (branch_id, number, order_id, vehicle_plate, driver_name, driver_phone)
  values (v_o.branch_id, public.next_doc_number(v_o.branch_id, 'DN'), p_order,
          nullif(trim(p_vehicle), ''), nullif(trim(p_driver), ''), nullif(trim(p_driver_phone), ''))
  returning id into v_dispatch;

  if p_lines is null or jsonb_array_length(p_lines) = 0 then
    for v_ol in select * from public.order_lines where order_id = p_order order by created_at, id loop
      v_left := v_ol.bags;
      for v_lot in
        select s.lot_id, s.bags from public.stock_by_lot s
        where s.branch_id = v_o.branch_id and s.product_id = v_ol.product_id and s.bags > 0
        order by s.received_on, s.lot_no loop
        exit when v_left = 0;
        v_take := least(v_left, v_lot.bags);
        insert into public.dispatch_lines (dispatch_id, branch_id, order_line_id, lot_id, bags)
        values (v_dispatch, v_o.branch_id, v_ol.id, v_lot.lot_id, v_take);
        v_left := v_left - v_take;
      end loop;
      if v_left > 0 then raise exception 'not enough stock in the lots for this order' using errcode = 'P0001'; end if;
    end loop;
  else
    insert into public.dispatch_lines (dispatch_id, branch_id, order_line_id, lot_id, bags)
    select v_dispatch, v_o.branch_id, (l ->> 'order_line_id')::uuid, (l ->> 'lot_id')::uuid, (l ->> 'bags')::int
    from jsonb_array_elements(p_lines) l
    where (l ->> 'bags')::int > 0;

    -- lot must belong to this branch and to the product of the order line
    select string_agg(dl.id::text, ',') into v_bad
    from public.dispatch_lines dl
    join public.order_lines ol on ol.id = dl.order_line_id
    join public.finished_lots fl on fl.id = dl.lot_id
    where dl.dispatch_id = v_dispatch
      and (ol.order_id <> p_order or fl.product_id <> ol.product_id or fl.branch_id <> v_o.branch_id);
    if v_bad is not null then raise exception 'a lot does not match the order line'; end if;
  end if;

  -- bags per order line must equal the ordered bags (never more)
  if exists (
    select 1 from public.order_lines ol
    left join (select order_line_id, sum(bags) b from public.dispatch_lines
               where dispatch_id = v_dispatch group by 1) d on d.order_line_id = ol.id
    where ol.order_id = p_order and coalesce(d.b, 0) <> ol.bags) then
    raise exception 'dispatched bags must equal the ordered bags' using errcode = 'P0001';
  end if;

  -- write the ledger
  insert into public.stock_moves (branch_id, product_id, lot_id, qty_bags, reason, ref_table, ref_id)
  select v_o.branch_id, fl.product_id, dl.lot_id, -sum(dl.bags), 'dispatch', 'dispatches', v_dispatch
  from public.dispatch_lines dl join public.finished_lots fl on fl.id = dl.lot_id
  where dl.dispatch_id = v_dispatch
  group by fl.product_id, dl.lot_id;

  -- a lot can never go below zero
  if exists (
    select 1 from public.stock_by_lot s
    where s.lot_id in (select lot_id from public.dispatch_lines where dispatch_id = v_dispatch) and s.bags < 0) then
    raise exception 'not enough bags in the lot' using errcode = 'P0001';
  end if;

  insert into public.invoices (branch_id, number, order_id, dispatch_id, customer_id, total_minor, currency)
  values (v_o.branch_id, public.next_doc_number(v_o.branch_id, 'INV'), p_order, v_dispatch,
          v_o.customer_id, public.order_total(p_order), v_o.currency);

  update public.orders set status = 'loaded' where id = p_order;
  return v_dispatch;
end $$;
revoke execute on function public._dispatch(uuid, text, text, text, jsonb) from public, anon, authenticated;

create or replace function public.post_dispatch(
  p_order uuid, p_vehicle text default null, p_driver text default null,
  p_driver_phone text default null, p_lines jsonb default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_branch uuid;
begin
  select branch_id into v_branch from public.orders where id = p_order;
  if v_branch is null then raise exception 'order not found'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_branch);
  return public._dispatch(p_order, p_vehicle, p_driver, p_driver_phone, p_lines);
end $$;

-- Proposed lots for a dispatch (oldest first), for the dispatch screen.
create or replace function public.propose_lots(p_order uuid) returns table (
  order_line_id uuid, product_id uuid, lot_id uuid, lot_no text, received_on date, lot_bags int, take_bags int
) language plpgsql stable security definer set search_path = public as $$
declare v_o public.orders; v_ol record; v_lot record; v_left int;
begin
  select * into v_o from public.orders where id = p_order;
  if not public.auth_can(array['owner','sales_clerk','storekeeper']::public.app_role[], v_o.branch_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  for v_ol in select * from public.order_lines where order_id = p_order order by created_at, id loop
    v_left := v_ol.bags;
    for v_lot in select * from public.stock_by_lot s
      where s.branch_id = v_o.branch_id and s.product_id = v_ol.product_id and s.bags > 0
      order by s.received_on, s.lot_no loop
      order_line_id := v_ol.id; product_id := v_ol.product_id; lot_id := v_lot.lot_id;
      lot_no := v_lot.lot_no; received_on := v_lot.received_on; lot_bags := v_lot.bags;
      take_bags := least(v_left, v_lot.bags);
      v_left := v_left - take_bags;
      return next;
    end loop;
  end loop;
end $$;

create or replace function public.mark_delivered(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders;
begin
  select * into v_o from public.orders where id = p_order for update;
  if v_o.id is null then raise exception 'order not found'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_o.branch_id);
  if v_o.status <> 'loaded' then raise exception 'only a loaded order can be marked delivered'; end if;
  update public.orders set status = 'delivered', delivered_at = now() where id = p_order;
end $$;

-- Payment core: number, row, and the order moves to paid when its invoice is covered.
create or replace function public._record_payment(
  p_branch uuid, p_customer uuid, p_invoice uuid, p_amount bigint,
  p_method public.payment_method, p_reference text, p_paid_on date
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_currency text; v_inv public.invoices;
begin
  select currency into v_currency from public.branches where id = p_branch;
  if not exists (select 1 from public.customers where id = p_customer and branch_id = p_branch) then
    raise exception 'customer not found in this branch';
  end if;
  if p_amount is null or p_amount <= 0 then raise exception 'amount must be more than zero'; end if;
  if p_invoice is not null then
    select * into v_inv from public.invoices where id = p_invoice;
    if v_inv.customer_id <> p_customer then raise exception 'invoice belongs to another customer'; end if;
  end if;

  insert into public.customer_payments (branch_id, number, customer_id, invoice_id, amount_minor, currency,
                                        method, reference, paid_on)
  values (p_branch, public.next_doc_number(p_branch, 'PAY'), p_customer, p_invoice, p_amount, v_currency,
          p_method, nullif(trim(p_reference), ''), coalesce(p_paid_on, current_date))
  returning id into v_id;

  if p_invoice is not null and (select coalesce(sum(amount_minor), 0) from public.customer_payments
                                where invoice_id = p_invoice) >= v_inv.total_minor then
    update public.orders set status = 'paid'
     where id = v_inv.order_id and status in ('loaded', 'delivered');
  end if;
  return v_id;
end $$;
revoke execute on function public._record_payment(uuid, uuid, uuid, bigint, public.payment_method, text, date)
  from public, anon, authenticated;

create or replace function public.record_payment(
  p_customer uuid, p_amount_minor bigint, p_method public.payment_method,
  p_invoice uuid default null, p_reference text default null, p_paid_on date default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_branch uuid;
begin
  select branch_id into v_branch from public.customers where id = p_customer;
  if v_branch is null then raise exception 'customer not found'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_branch);
  return public._record_payment(v_branch, p_customer, p_invoice, p_amount_minor, p_method, p_reference, p_paid_on);
end $$;

-- Counter sale: order + dispatch from oldest lots + invoice + payment, all or nothing.
-- p_customer null = walk-in. p_method null = on credit (known customer only).
create or replace function public.post_counter_sale(
  p_branch uuid, p_lines jsonb, p_customer uuid default null,
  p_method public.payment_method default 'cash', p_reference text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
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

  if p_method is not null then
    v_payment := public._record_payment(p_branch, v_customer, v_invoice.id, v_invoice.total_minor,
                                        p_method, p_reference, current_date);
  end if;

  return jsonb_build_object('order_id', v_order, 'dispatch_id', v_dispatch, 'invoice_id', v_invoice.id,
                            'payment_id', v_payment, 'total_minor', v_invoice.total_minor,
                            'invoice_number', v_invoice.number);
end $$;

-- ---------------------------------------------------------------- audit
create trigger audit after insert or update or delete on public.customers
  for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.orders
  for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.order_lines
  for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.dispatches
  for each row execute function public.audit_row();
create trigger audit after insert on public.dispatch_lines
  for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.invoices
  for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.customer_payments
  for each row execute function public.audit_row();

-- ---------------------------------------------------------------- RLS
alter table public.customers enable row level security;
alter table public.orders enable row level security;
alter table public.order_lines enable row level security;
alter table public.dispatches enable row level security;
alter table public.dispatch_lines enable row level security;
alter table public.invoices enable row level security;
alter table public.customer_payments enable row level security;

create policy customers_read on public.customers for select to authenticated using (
  public.auth_can(array['owner','storekeeper','sales_clerk']::public.app_role[], branch_id)
  or public.auth_accountant_can('customer_balances', branch_id));
create policy customers_update on public.customers for update to authenticated
  using (public.auth_can(array['owner','sales_clerk']::public.app_role[], branch_id))
  with check (public.auth_can(array['owner','sales_clerk']::public.app_role[], branch_id));

do $$
declare t text;
begin
  foreach t in array array['orders', 'order_lines', 'dispatches', 'dispatch_lines'] loop
    execute format($f$
      create policy %1$s_read on public.%1$s for select to authenticated using (
        public.auth_can(array['owner','storekeeper','sales_clerk']::public.app_role[], branch_id)
        or public.auth_accountant_can('orders', branch_id));
    $f$, t);
  end loop;
end $$;

create policy invoices_read on public.invoices for select to authenticated using (
  public.auth_can(array['owner','sales_clerk']::public.app_role[], branch_id)
  or public.auth_accountant_can('invoices', branch_id));
create policy invoices_pdf on public.invoices for update to authenticated
  using (public.auth_can(array['owner','sales_clerk']::public.app_role[], branch_id))
  with check (public.auth_can(array['owner','sales_clerk']::public.app_role[], branch_id));
create policy payments_read on public.customer_payments for select to authenticated using (
  public.auth_can(array['owner','sales_clerk']::public.app_role[], branch_id)
  or public.auth_accountant_can('payments', branch_id));

-- writes only through the functions above
revoke insert, delete, truncate on public.customers, public.orders, public.order_lines, public.dispatches,
  public.dispatch_lines, public.invoices, public.customer_payments from anon, authenticated;
revoke update on public.orders, public.order_lines, public.dispatches, public.dispatch_lines,
  public.customer_payments from anon, authenticated;
revoke all on public.customers, public.orders, public.order_lines, public.dispatches, public.dispatch_lines,
  public.invoices, public.customer_payments from anon;
revoke all on public.customer_balances, public.invoice_status from anon;
