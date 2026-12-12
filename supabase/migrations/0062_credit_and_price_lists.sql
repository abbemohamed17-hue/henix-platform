-- 0062 Credit block (A4) and price lists per customer group or zone with volume tiers (A3).
--
-- A4 Credit block. Open balance = unpaid invoices (same sum as customer_balances) + orders not yet
-- invoiced (new or confirmed). For a sale on credit (the unpaid part of it):
--   * above 80% of the credit limit after this order -> warning on the screen (not stored here)
--   * above 100%                                     -> blocked
--   * an invoice more than 15 days past its due date -> blocked (customer without a limit: warning only)
--   * cash paid in full at the counter is never checked
-- The rules are constants (there is no branch settings table): 80 / 100 / 15, the same numbers as
-- lib/credit.ts. The check runs in the database on every path that makes or confirms an order:
-- counter sale, staff order, order link / customer page, quote -> order, and confirm_order.
-- The owner lets one blocked order through with allow_credit_once(): a one-time pass, valid for
-- 10 minutes, used by the next blocked check for that customer. The order then records who, when
-- and why (orders.credit_override_*). Passes and orders are audited by trigger.
--
-- A3 Price lists. A list belongs to a branch, has a name ("Wholesale", "Zone Hiiraan"), its own
-- price per product (integer minor units, branch currency) and optional volume tiers
-- ("100+ bags -> 23.00" or "100+ bags -> 5% off"). A customer may have one list. An order line takes
-- the customer's price (with the best tier for the bags) and falls back to the product's normal
-- price. That price becomes the line's list price, so the discount rules stay as they are (staff may
-- only go lower). Public pages show only the visiting customer's own prices; a public order whose
-- customer was only matched by phone number gets the normal prices (never another customer's list).
--
-- Existing functions redefined here (each a copy of its latest version with a small change):
--   _create_order (0047), confirm_order (0003), _counter_sale (0052), add_order_line (0040),
--   create_quote / convert_quote (0054), public_submit_order (0035), public_order_link (0047),
--   public_customer_page (0035).

-- ============================================================================ A3 tables
create table public.price_lists (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  name text not null check (length(trim(name)) between 1 and 60),
  note text check (note is null or length(note) <= 300),
  is_active boolean not null default true,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create unique index price_lists_name on public.price_lists (branch_id, lower(name));

create table public.price_list_items (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  price_list_id uuid not null references public.price_lists(id),
  product_id uuid not null references public.products(id),
  price_minor bigint not null check (price_minor >= 0 and price_minor <= 1000000000),
  currency text not null check (currency in ('USD', 'KES')),
  created_at timestamptz not null default now(),
  unique (price_list_id, product_id)
);

-- A tier: from min_bags bags on one product (or every product of the list when product_id is null),
-- either a fixed price per bag (one product only) or a percentage off the list's price.
create table public.price_list_tiers (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  price_list_id uuid not null references public.price_lists(id),
  product_id uuid references public.products(id),
  min_bags integer not null check (min_bags between 2 and 100000),
  price_minor bigint check (price_minor >= 0 and price_minor <= 1000000000),
  percent_off integer check (percent_off between 1 and 90),
  created_at timestamptz not null default now(),
  check ((price_minor is null) <> (percent_off is null)),
  check (price_minor is null or product_id is not null)
);
create index on public.price_list_tiers (price_list_id);

alter table public.customers add column if not exists price_list_id uuid references public.price_lists(id);

alter table public.price_lists enable row level security;
alter table public.price_list_items enable row level security;
alter table public.price_list_tiers enable row level security;
create policy price_lists_read on public.price_lists for select to authenticated
  using (public.auth_can(array['owner','sales_clerk']::public.app_role[], branch_id));
create policy price_list_items_read on public.price_list_items for select to authenticated
  using (public.auth_can(array['owner','sales_clerk']::public.app_role[], branch_id));
create policy price_list_tiers_read on public.price_list_tiers for select to authenticated
  using (public.auth_can(array['owner','sales_clerk']::public.app_role[], branch_id));
revoke all on public.price_lists, public.price_list_items, public.price_list_tiers from anon;
revoke insert, update, delete, truncate on public.price_lists, public.price_list_items, public.price_list_tiers from authenticated;
grant select on public.price_lists, public.price_list_items, public.price_list_tiers to authenticated;

create trigger audit after insert or update or delete on public.price_lists
  for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.price_list_items
  for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.price_list_tiers
  for each row execute function public.audit_row();

-- Only the owner sets a customer's price list (customers are otherwise editable by sales clerks),
-- and the list must belong to the customer's branch.
create or replace function public._guard_customer_price_list() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.price_list_id is not distinct from (case when tg_op = 'UPDATE' then old.price_list_id end) then return new; end if;
  if new.price_list_id is not null
     and not exists (select 1 from public.price_lists where id = new.price_list_id and branch_id = new.branch_id) then
    raise exception 'price list not found in this branch' using errcode = 'P0001';
  end if;
  if current_user in ('authenticated', 'anon') and public.auth_role() is distinct from 'owner' then
    raise exception 'only the owner can change the price list of a customer' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public._guard_customer_price_list() from public, anon, authenticated;
create trigger customers_guard_price_list before insert or update of price_list_id on public.customers
  for each row execute function public._guard_customer_price_list();

-- ============================================================================ A3 price logic
-- Price per bag for this customer and quantity: the list's price (or the normal price when the list
-- has none for the product), lowered by the best volume tier reached. Null = product not for sale.
-- Same rule as lib/pricing.ts (customerPrice).
create or replace function public._customer_price(p_branch uuid, p_customer uuid, p_product uuid, p_bags integer)
returns bigint language plpgsql stable security definer set search_path = public as $$
declare v_normal bigint; v_list uuid; v_base bigint; v_best bigint;
begin
  select cp.price_minor into v_normal from public.current_prices cp
    join public.products p on p.id = cp.product_id and p.is_active
   where cp.product_id = p_product and cp.branch_id = p_branch;
  if v_normal is null then return null; end if;
  select pl.id into v_list from public.customers c
    join public.price_lists pl on pl.id = c.price_list_id and pl.branch_id = p_branch and pl.is_active
   where c.id = p_customer and c.branch_id = p_branch;
  if v_list is null then return v_normal; end if;
  v_base := coalesce((select price_minor from public.price_list_items where price_list_id = v_list and product_id = p_product), v_normal);
  select min(coalesce(t.price_minor, (v_base * (100 - t.percent_off)) / 100)) into v_best
    from public.price_list_tiers t
   where t.price_list_id = v_list and (t.product_id = p_product or t.product_id is null)
     and t.min_bags <= greatest(coalesce(p_bags, 1), 1);
  return least(v_base, coalesce(v_best, v_base));
end $$;
revoke execute on function public._customer_price(uuid, uuid, uuid, integer) from public, anon, authenticated;

-- Products for a public page, priced for one customer (null = normal prices). Same fields as
-- _shop_products plus 'tiers' (only this customer's own tiers, as final prices). No stock numbers,
-- no cost prices, nothing from other lists.
create or replace function public._shop_products_for(p_branch uuid, p_customer uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', sa.product_id, 'name', sa.name, 'name_so', sa.name_so, 'bag_size_kg', sa.bag_size_kg,
      'price_minor', public._customer_price(p_branch, p_customer, sa.product_id, 1), 'currency', cp.currency,
      'tiers', coalesce((
        select jsonb_agg(jsonb_build_object('min_bags', x.min_bags, 'price_minor', x.price) order by x.min_bags)
          from (select distinct t.min_bags, public._customer_price(p_branch, p_customer, sa.product_id, t.min_bags) as price
                  from public.customers c
                  join public.price_lists pl on pl.id = c.price_list_id and pl.branch_id = p_branch and pl.is_active
                  join public.price_list_tiers t on t.price_list_id = pl.id and (t.product_id = sa.product_id or t.product_id is null)
                 where c.id = p_customer) x
         where x.price < public._customer_price(p_branch, p_customer, sa.product_id, 1)), '[]'::jsonb),
      'stock', case when sa.available_bags <= 0 then 'out'
                    when sa.available_bags <= sa.reorder_level_bags then 'low' else 'in' end)
      order by sa.name), '[]'::jsonb)
  from (select s.product_id, s.name, s.name_so, s.bag_size_kg, s.reorder_level_bags,
               s.bags - coalesce((select sum(ol.bags) from public.order_lines ol join public.orders o on o.id = ol.order_id
                                   where o.branch_id = p_branch and ol.product_id = s.product_id and o.status = 'confirmed'
                                     and not exists (select 1 from public.dispatches d where d.order_id = o.id)), 0) as available_bags
        from (select p.id as product_id, p.name, p.name_so, p.bag_size_kg,
                     coalesce(pbs.reorder_level_bags, 0) as reorder_level_bags,
                     coalesce((select sum(m.qty_bags) from public.stock_moves m
                               where m.branch_id = p_branch and m.product_id = p.id), 0) as bags
              from public.products p
              left join public.product_branch_settings pbs on pbs.product_id = p.id and pbs.branch_id = p_branch
              where p.is_active and coalesce(pbs.is_sold_here, true)) s) sa
  join public.current_prices cp on cp.product_id = sa.product_id and cp.branch_id = p_branch
$$;
revoke execute on function public._shop_products_for(uuid, uuid) from public, anon, authenticated;

-- ============================================================================ A3 owner functions
create or replace function public.save_price_list(p_branch uuid, p_id uuid, p_name text, p_active boolean, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public.require_role(array['owner']::public.app_role[], p_branch);
  if coalesce(trim(p_name), '') = '' then raise exception 'write a name for the price list' using errcode = 'P0001'; end if;
  if exists (select 1 from public.price_lists where branch_id = p_branch and lower(name) = lower(trim(p_name))
              and id is distinct from p_id) then
    raise exception 'a price list with this name already exists' using errcode = 'P0001';
  end if;
  if p_id is null then
    insert into public.price_lists (branch_id, name, note, is_active)
    values (p_branch, trim(p_name), nullif(left(trim(coalesce(p_note, '')), 300), ''), coalesce(p_active, true))
    returning id into v_id;
  else
    update public.price_lists set name = trim(p_name), note = nullif(left(trim(coalesce(p_note, '')), 300), ''),
           is_active = coalesce(p_active, is_active)
     where id = p_id and branch_id = p_branch returning id into v_id;
    if v_id is null then raise exception 'price list not found' using errcode = 'P0001'; end if;
  end if;
  return v_id;
end $$;

-- price null = take the product off the list (the customer then pays the normal price)
create or replace function public.set_price_list_item(p_list uuid, p_product uuid, p_price_minor bigint)
returns void language plpgsql security definer set search_path = public as $$
declare v public.price_lists; v_currency text;
begin
  select * into v from public.price_lists where id = p_list;
  if v.id is null then raise exception 'price list not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner']::public.app_role[], v.branch_id);
  if p_price_minor is null then
    delete from public.price_list_items where price_list_id = p_list and product_id = p_product;
    return;
  end if;
  if p_price_minor < 0 or p_price_minor > 1000000000 then raise exception 'price must be 0 or more' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.products where id = p_product and is_active) then
    raise exception 'product not found' using errcode = 'P0001';
  end if;
  select currency into v_currency from public.branches where id = v.branch_id;
  insert into public.price_list_items (branch_id, price_list_id, product_id, price_minor, currency)
  values (v.branch_id, p_list, p_product, p_price_minor, v_currency)
  on conflict (price_list_id, product_id) do update set price_minor = excluded.price_minor;
end $$;

create or replace function public.add_price_list_tier(p_list uuid, p_product uuid, p_min_bags integer,
  p_price_minor bigint, p_percent_off integer) returns uuid
language plpgsql security definer set search_path = public as $$
declare v public.price_lists; v_id uuid;
begin
  select * into v from public.price_lists where id = p_list;
  if v.id is null then raise exception 'price list not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner']::public.app_role[], v.branch_id);
  if p_min_bags is null or p_min_bags < 2 or p_min_bags > 100000 then
    raise exception 'a volume price starts at 2 bags or more' using errcode = 'P0001';
  end if;
  if (p_price_minor is null) = (p_percent_off is null) then
    raise exception 'give either a price per bag or a percentage off' using errcode = 'P0001';
  end if;
  if p_price_minor is not null and p_product is null then
    raise exception 'a fixed volume price needs a product' using errcode = 'P0001';
  end if;
  if p_percent_off is not null and (p_percent_off < 1 or p_percent_off > 90) then
    raise exception 'percentage off must be between 1 and 90' using errcode = 'P0001';
  end if;
  if p_price_minor is not null and (p_price_minor < 0 or p_price_minor > 1000000000) then
    raise exception 'price must be 0 or more' using errcode = 'P0001';
  end if;
  if p_product is not null and not exists (select 1 from public.products where id = p_product and is_active) then
    raise exception 'product not found' using errcode = 'P0001';
  end if;
  insert into public.price_list_tiers (branch_id, price_list_id, product_id, min_bags, price_minor, percent_off)
  values (v.branch_id, p_list, p_product, p_min_bags, p_price_minor, p_percent_off)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.remove_price_list_tier(p_tier uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_branch uuid;
begin
  select branch_id into v_branch from public.price_list_tiers where id = p_tier;
  if v_branch is null then raise exception 'volume price not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner']::public.app_role[], v_branch);
  delete from public.price_list_tiers where id = p_tier;
end $$;

create or replace function public.set_customer_price_list(p_customer uuid, p_list uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v public.customers;
begin
  select * into v from public.customers where id = p_customer;
  if v.id is null then raise exception 'customer not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner']::public.app_role[], v.branch_id);
  if v.is_walk_in and p_list is not null then
    raise exception 'the walk-in customer pays the normal price' using errcode = 'P0001';
  end if;
  if p_list is not null and not exists (select 1 from public.price_lists where id = p_list and branch_id = v.branch_id and is_active) then
    raise exception 'price list not found in this branch' using errcode = 'P0001';
  end if;
  update public.customers set price_list_id = p_list where id = p_customer;
end $$;

revoke execute on function
  public.save_price_list(uuid, uuid, text, boolean, text),
  public.set_price_list_item(uuid, uuid, bigint),
  public.add_price_list_tier(uuid, uuid, integer, bigint, integer),
  public.remove_price_list_tier(uuid),
  public.set_customer_price_list(uuid, uuid)
  from public, anon;
grant execute on function
  public.save_price_list(uuid, uuid, text, boolean, text),
  public.set_price_list_item(uuid, uuid, bigint),
  public.add_price_list_tier(uuid, uuid, integer, bigint, integer),
  public.remove_price_list_tier(uuid),
  public.set_customer_price_list(uuid, uuid)
  to authenticated;

-- ============================================================================ A4 credit
alter table public.orders
  add column if not exists credit_override_at timestamptz,
  add column if not exists credit_override_by uuid,
  add column if not exists credit_override_by_name text,
  add column if not exists credit_override_reason text check (credit_override_reason is null or length(credit_override_reason) <= 200);

-- One-time owner pass: "let the next blocked order of this customer through".
create table public.credit_passes (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  customer_id uuid not null references public.customers(id),
  reason text not null check (length(reason) between 1 and 200),
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now(),
  used_at timestamptz,
  used_order_id uuid references public.orders(id),
  withdrawn_at timestamptz
);
create index on public.credit_passes (customer_id, created_at desc);
alter table public.credit_passes enable row level security;
create policy credit_passes_read on public.credit_passes for select to authenticated
  using (public.auth_can(array['owner','sales_clerk']::public.app_role[], branch_id));
revoke all on public.credit_passes from anon;
revoke insert, update, delete, truncate on public.credit_passes from authenticated;
grant select on public.credit_passes to authenticated;
create trigger audit after insert or update or delete on public.credit_passes
  for each row execute function public.audit_row();

-- Open balance (unpaid invoices + orders not yet invoiced, one order left out) and how many days
-- the oldest unpaid invoice is past its due date (0 = nothing overdue).
create or replace function public._credit_numbers(p_customer uuid, p_exclude_order uuid)
returns table (used_minor bigint, overdue_days integer)
language sql stable security definer set search_path = public as $$
  select (coalesce((select sum(inv.total_minor + coalesce(adj.s, 0))
                      from public.invoices inv
                      left join lateral (select sum(a.amount_minor) s from public.invoice_adjustments a where a.invoice_id = inv.id) adj on true
                     where inv.customer_id = p_customer), 0)
        - coalesce((select sum(amount_minor) from public.customer_payments where customer_id = p_customer), 0)
        + coalesce((select sum(public.order_total(o.id)) from public.orders o
                     where o.customer_id = p_customer and o.status in ('new', 'confirmed')
                       and o.id is distinct from p_exclude_order
                       and not exists (select 1 from public.invoices i where i.order_id = o.id)), 0))::bigint,
         coalesce((select max(current_date - i.due_on) from public.invoices i
                    where i.customer_id = p_customer and i.due_on < current_date
                      and not public.invoice_is_void(i.id)
                      and public.invoice_total(i.id)
                          - coalesce((select sum(p.amount_minor) from public.customer_payments p where p.invoice_id = i.id), 0) > 0), 0)::integer
$$;
revoke execute on function public._credit_numbers(uuid, uuid) from public, anon, authenticated;

-- The rule (same as lib/credit.ts creditCheck). p_extra = the unpaid part of the new sale.
create or replace function public._credit_state(p_customer uuid, p_extra bigint, p_exclude_order uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  c_warn_pct constant int := 80;     -- warning above this share of the limit
  c_block_pct constant int := 100;   -- blocked above this share of the limit
  c_overdue_days constant int := 15; -- blocked (warning without a limit) when an invoice is this many days past due
  v_limit bigint; v_used bigint; v_overdue int; v_after bigint;
  v_reasons text[] := '{}'; v_state text := 'ok';
begin
  select credit_limit_minor into v_limit from public.customers where id = p_customer;
  select n.used_minor, n.overdue_days into v_used, v_overdue from public._credit_numbers(p_customer, p_exclude_order) n;
  v_after := v_used + greatest(coalesce(p_extra, 0), 0);
  if v_overdue > c_overdue_days then
    v_reasons := v_reasons || 'overdue'::text;
    v_state := case when v_limit is null then 'warn' else 'block' end;
  end if;
  if v_limit is not null then
    if v_after * 100 > v_limit * c_block_pct then
      v_reasons := v_reasons || 'over_limit'::text; v_state := 'block';
    elsif v_after * 100 > v_limit * c_warn_pct then
      v_reasons := v_reasons || 'near_limit'::text;
      if v_state = 'ok' then v_state := 'warn'; end if;
    end if;
  end if;
  return jsonb_build_object('state', v_state, 'reasons', to_jsonb(v_reasons), 'limit_minor', v_limit,
                            'used_minor', v_used, 'after_minor', v_after, 'overdue_days', v_overdue);
end $$;
revoke execute on function public._credit_state(uuid, bigint, uuid) from public, anon, authenticated;

-- The gate every order path calls with the unpaid amount. An order that already carries an owner
-- override passes; otherwise a fresh owner pass for this customer is used and written on the order.
create or replace function public._credit_gate(p_order uuid, p_amount bigint) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders; v_s jsonb; v_pass public.credit_passes;
begin
  if coalesce(p_amount, 0) <= 0 then return; end if;
  select * into v_o from public.orders where id = p_order;
  if v_o.id is null or v_o.credit_override_at is not null then return; end if;
  v_s := public._credit_state(v_o.customer_id, p_amount, p_order);
  if v_s ->> 'state' <> 'block' then return; end if;

  select * into v_pass from public.credit_passes
   where customer_id = v_o.customer_id and used_at is null and withdrawn_at is null
     and created_at > now() - interval '10 minutes'
   order by created_at desc limit 1 for update;
  if v_pass.id is not null then
    update public.credit_passes set used_at = now(), used_order_id = p_order where id = v_pass.id;
    update public.orders set credit_override_at = now(), credit_override_by = v_pass.created_by,
           credit_override_by_name = v_pass.created_by_name, credit_override_reason = v_pass.reason
     where id = p_order;
    return;
  end if;
  if (v_s -> 'reasons') ? 'overdue' then
    raise exception 'credit blocked: this customer has an invoice more than 15 days overdue' using errcode = 'P0001';
  end if;
  raise exception 'credit limit reached for this customer' using errcode = 'P0001';
end $$;
revoke execute on function public._credit_gate(uuid, bigint) from public, anon, authenticated;

-- Owner: let the next blocked order of this customer through (valid 10 minutes, used once).
create or replace function public.allow_credit_once(p_customer uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v public.customers; v_id uuid;
begin
  select * into v from public.customers where id = p_customer;
  if v.id is null then raise exception 'customer not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner']::public.app_role[], v.branch_id);
  insert into public.credit_passes (branch_id, customer_id, reason, created_by_name)
  values (v.branch_id, v.id, coalesce(nullif(left(trim(coalesce(p_reason, '')), 200), ''), 'Owner let this order through'),
          (select full_name from public.profiles where id = auth.uid()))
  returning id into v_id;
  return v_id;
end $$;

-- Owner: take back a pass that was not needed (the sale went through without it, or failed).
create or replace function public.withdraw_credit_pass(p_pass uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_branch uuid;
begin
  select branch_id into v_branch from public.credit_passes where id = p_pass;
  if v_branch is null then return; end if;
  perform public.require_role(array['owner']::public.app_role[], v_branch);
  update public.credit_passes set withdrawn_at = now() where id = p_pass and used_at is null and withdrawn_at is null;
end $$;

revoke execute on function public.allow_credit_once(uuid, text), public.withdraw_credit_pass(uuid) from public, anon;
grant execute on function public.allow_credit_once(uuid, text), public.withdraw_credit_pass(uuid) to authenticated;

-- Credit numbers per customer for the screens (owner and sales clerk of the branch).
create or replace view public.customer_credit as
select c.id as customer_id, c.branch_id, b.currency, c.credit_limit_minor, c.price_list_id,
       (coalesce(i.total, 0) - coalesce(p.total, 0) + coalesce(o.total, 0))::bigint as used_minor,
       coalesce(d.days, 0)::integer as overdue_days
  from public.customers c
  join public.branches b on b.id = c.branch_id
  -- same numbers as _credit_numbers(c.id, null) (that function is not open to signed-in users)
  left join lateral (select sum(inv.total_minor + coalesce(adj.s, 0)) as total
                       from public.invoices inv
                       left join lateral (select sum(a.amount_minor) s from public.invoice_adjustments a where a.invoice_id = inv.id) adj on true
                      where inv.customer_id = c.id) i on true
  left join lateral (select sum(cp.amount_minor) as total from public.customer_payments cp where cp.customer_id = c.id) p on true
  left join lateral (select sum(public.order_total(x.id)) as total from public.orders x
                      where x.customer_id = c.id and x.status in ('new', 'confirmed')
                        and not exists (select 1 from public.invoices i2 where i2.order_id = x.id)) o on true
  left join lateral (select max(current_date - i3.due_on) as days from public.invoices i3
                      where i3.customer_id = c.id and i3.due_on < current_date
                        and not public.invoice_is_void(i3.id)
                        and public.invoice_total(i3.id)
                            - coalesce((select sum(p3.amount_minor) from public.customer_payments p3 where p3.invoice_id = i3.id), 0) > 0) d on true
 where c.is_active and not c.is_walk_in
   and ((select public.auth_all_branches()) or (c.branch_id = (select public.auth_branch()) and (select public.auth_is_active())))
   and (select public.auth_role()) = any (array['owner'::app_role, 'sales_clerk'::app_role]);
revoke all on public.customer_credit from anon;
revoke insert, update, delete, truncate on public.customer_credit from authenticated;
grant select on public.customer_credit to authenticated;

-- ============================================================================ redefined order paths
-- _create_order (0047) + customer price per line + credit gate for orders that are not counter sales
-- (the counter sale checks only its unpaid part, in _counter_sale).
create or replace function public._create_order(
  p_branch uuid, p_customer uuid, p_channel public.order_channel, p_lines jsonb, p_note text,
  p_staff uuid, p_created_by uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_order uuid;
  v_currency text;
  v_line record;
  v_price record;
  v_list bigint;
  v_unit bigint;
  v_count int := 0;
  -- a public order whose customer is not fixed by the link (matched by phone, or new): normal
  -- prices, and the credit check waits for staff to confirm the order
  v_unverified boolean := p_channel = 'link' and coalesce(current_setting('henix.unverified_customer', true), '') = 'on';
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
    v_list := case when v_unverified then v_price.price_minor
                   else public._customer_price(p_branch, p_customer, v_line.product_id, v_line.bags::int) end;
    v_unit := v_list;
    if p_channel in ('counter', 'whatsapp') and v_line.typed is not null then
      if v_line.typed > v_list then raise exception 'price cannot be above the list price'; end if;
      v_unit := v_line.typed;
    end if;
    insert into public.order_lines (order_id, branch_id, product_id, bags, unit_price_minor, list_price_minor, currency)
    values (v_order, p_branch, v_line.product_id, v_line.bags, v_unit, v_list, v_price.currency);
    v_count := v_count + 1;
  end loop;
  if v_count = 0 then raise exception 'order has no bags'; end if;
  if p_channel <> 'counter' and not v_unverified then
    perform public._credit_gate(v_order, public.order_total(v_order));
  end if;
  return v_order;
end $$;
revoke execute on function public._create_order(uuid, uuid, public.order_channel, jsonb, text, uuid, uuid) from public, anon, authenticated;

-- confirm_order (0003): the credit gate replaces _check_credit.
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

  perform public._credit_gate(p_order, public.order_total(p_order));
  update public.orders set status = 'confirmed', confirmed_at = now() where id = p_order;
end $$;

-- _counter_sale (0052): the credit gate (on the unpaid part only) replaces _check_credit.
create or replace function public._counter_sale(p_branch uuid, p_lines jsonb, p_customer uuid,
  p_method public.payment_method, p_reference text, p_paid_minor bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_customer uuid; v_order uuid; v_dispatch uuid; v_invoice public.invoices; v_payment uuid;
  v_short text; v_total bigint; v_pay bigint;
begin
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], p_branch);
  if p_paid_minor is not null and p_paid_minor < 0 then raise exception 'the amount paid cannot be below zero' using errcode = 'P0001'; end if;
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

  v_total := public.order_total(v_order);
  v_pay := case when p_method is null then 0 else least(coalesce(p_paid_minor, v_total), v_total) end;
  if v_pay < v_total then
    if p_customer is null then
      raise exception 'a walk-in customer pays everything; choose the customer to sell with part payment' using errcode = 'P0001';
    end if;
    perform public._credit_gate(v_order, v_total - v_pay);
  end if;

  update public.orders set status = 'confirmed', confirmed_at = now() where id = v_order;
  v_dispatch := public._dispatch(v_order, null, null, null, null);
  update public.orders set status = 'delivered', delivered_at = now() where id = v_order;
  select * into v_invoice from public.invoices where dispatch_id = v_dispatch;

  if v_pay > 0 then
    v_payment := public._record_payment(p_branch, v_customer, v_invoice.id, v_pay, p_method, p_reference, current_date);
  end if;

  return jsonb_build_object('order_id', v_order, 'dispatch_id', v_dispatch, 'invoice_id', v_invoice.id,
                            'payment_id', v_payment, 'total_minor', v_invoice.total_minor,
                            'paid_minor', v_pay, 'invoice_number', v_invoice.number);
end $$;
revoke execute on function public._counter_sale(uuid, jsonb, uuid, public.payment_method, text, bigint)
  from public, anon, authenticated;

-- add_order_line (0040): the new line takes the customer's price for its bags.
create or replace function public.add_order_line(p_order uuid, p_product uuid, p_bags int) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders; v_price record; v_list bigint;
begin
  select * into v_o from public.orders where id = p_order for update;
  if v_o.id is null then raise exception 'order not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_o.branch_id);
  if v_o.status not in ('new', 'confirmed') then
    raise exception 'this order is already dispatched; cancel the invoice instead' using errcode = 'P0001';
  end if;
  if p_bags is null or p_bags <= 0 or p_bags > 100000 then raise exception 'bags must be 1 or more' using errcode = 'P0001'; end if;
  select cp.price_minor, cp.currency into v_price from public.current_prices cp
    join public.products p on p.id = cp.product_id and p.is_active
   where cp.product_id = p_product and cp.branch_id = v_o.branch_id;
  if v_price.price_minor is null then raise exception 'product has no price in this branch' using errcode = 'P0001'; end if;
  v_list := public._customer_price(v_o.branch_id, v_o.customer_id, p_product, p_bags);
  insert into public.order_lines (order_id, branch_id, product_id, bags, unit_price_minor, list_price_minor, currency)
  values (p_order, v_o.branch_id, p_product, p_bags, v_list, v_list, v_price.currency)
  on conflict (order_id, product_id) do update set bags = public.order_lines.bags + excluded.bags;
  perform public._reconfirm(p_order);
end $$;

-- create_quote (0054): the offered price starts from the customer's price.
create or replace function public.create_quote(p_branch uuid, p_customer uuid, p_lines jsonb,
  p_valid_until date, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_currency text; v_line record; v_price record; v_list bigint; v_unit bigint; v_count int := 0;
begin
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], p_branch);
  select currency into v_currency from public.branches where id = p_branch and is_active;
  if v_currency is null then raise exception 'branch not active' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.customers where id = p_customer and branch_id = p_branch and is_active) then
    raise exception 'customer not found in this branch' using errcode = 'P0001';
  end if;
  if p_valid_until is null or p_valid_until < current_date then
    raise exception 'the quote must be valid until today or later' using errcode = 'P0001';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then raise exception 'lines must be a list' using errcode = 'P0001'; end if;

  insert into public.quotes (branch_id, number, customer_id, valid_until, currency, note)
  values (p_branch, public.next_doc_number(p_branch, 'QUO'), p_customer, p_valid_until, v_currency, nullif(trim(p_note), ''))
  returning id into v_id;

  for v_line in
    select (l ->> 'product_id')::uuid as product_id, sum((l ->> 'bags')::int) as bags,
           min(case when coalesce(l ->> 'unit_price_minor', '') ~ '^[0-9]{1,15}$' then (l ->> 'unit_price_minor')::bigint end) as typed
      from jsonb_array_elements(p_lines) l
     where coalesce(l ->> 'bags', '') ~ '^[0-9]{1,6}$' and (l ->> 'bags')::int > 0
     group by 1 loop
    select cp.price_minor, cp.currency into v_price from public.current_prices cp
      join public.products p on p.id = cp.product_id and p.is_active
     where cp.product_id = v_line.product_id and cp.branch_id = p_branch;
    if v_price.price_minor is null then raise exception 'product has no price in this branch' using errcode = 'P0001'; end if;
    v_list := public._customer_price(p_branch, p_customer, v_line.product_id, v_line.bags::int);
    v_unit := coalesce(v_line.typed, v_list);
    if v_unit > v_list then raise exception 'price cannot be above the list price' using errcode = 'P0001'; end if;
    insert into public.quote_lines (branch_id, quote_id, product_id, bags, unit_price_minor, list_price_minor, currency)
    values (p_branch, v_id, v_line.product_id, v_line.bags, v_unit, v_list, v_price.currency);
    v_count := v_count + 1;
  end loop;
  if v_count = 0 then raise exception 'order has no bags' using errcode = 'P0001'; end if;
  return v_id;
end $$;

-- convert_quote (0054): never above the customer's price of today. The credit gate runs in _create_order.
create or replace function public.convert_quote(p_quote uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v public.quotes; v_order uuid; v_lines jsonb;
begin
  select * into v from public.quotes where id = p_quote for update;
  if v.id is null then raise exception 'quote not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v.branch_id);
  if v.status = 'converted' then raise exception 'this quote is already an order' using errcode = 'P0001'; end if;
  if v.status = 'cancelled' then raise exception 'this quote is cancelled' using errcode = 'P0001'; end if;
  select jsonb_agg(jsonb_build_object('product_id', ql.product_id, 'bags', ql.bags,
           'unit_price_minor', least(ql.unit_price_minor,
             coalesce(public._customer_price(ql.branch_id, v.customer_id, ql.product_id, ql.bags), ql.unit_price_minor))))
    into v_lines
    from public.quote_lines ql
   where ql.quote_id = p_quote;
  v_order := public._create_order(v.branch_id, v.customer_id, 'whatsapp', v_lines, 'From quote ' || v.number,
                                  public.auth_staff_id(), auth.uid());
  update public.quotes set status = 'converted', order_id = v_order where id = p_quote;
  return v_order;
end $$;

-- public_submit_order (0035): when the link does not name the customer, the order is made with
-- normal prices and without the credit check (staff confirm it later, and the check runs then).
create or replace function public.public_submit_order(p_token text, p_name text, p_phone text, p_lines jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_link public.order_links; v_customer uuid; v_order uuid; v_phone text; v_matched boolean := false;
        v_name text := left(trim(coalesce(p_name, '')), 120);
begin
  select * into v_link from public.order_links where token = p_token for update;
  if v_link.id is null or v_link.revoked_at is not null or v_link.expires_at <= now() then
    raise exception 'link expired' using errcode = 'P0001';
  end if;
  if v_link.order_id is not null then raise exception 'this link has already been used' using errcode = 'P0001'; end if;
  if v_name = '' or coalesce(trim(p_phone), '') = '' then
    raise exception 'name and phone are required' using errcode = 'P0001';
  end if;
  if length(p_phone) > 40 then raise exception 'phone number is too long' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'the basket is empty' using errcode = 'P0001';
  end if;
  if jsonb_array_length(p_lines) > 30 then raise exception 'too many lines' using errcode = 'P0001'; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l
             where coalesce(l ->> 'bags', '0') !~ '^[0-9]+$' or (l ->> 'bags')::int > 5000
                or coalesce(l ->> 'product_id', '') !~ '^[0-9a-f-]{36}$') then
    raise exception 'bags must be a whole number' using errcode = 'P0001';
  end if;
  v_phone := public.normalize_phone(p_phone);

  v_customer := v_link.customer_id;
  if v_customer is null then
    select id into v_customer from public.customers
     where branch_id = v_link.branch_id and not is_walk_in
       and public.normalize_phone(phone) = v_phone
     order by created_at limit 1;
    v_matched := v_customer is not null;
  end if;
  if v_customer is null then
    insert into public.customers (branch_id, name, phone) values (v_link.branch_id, v_name, v_phone)
    returning id into v_customer;
  end if;

  perform set_config('henix.unverified_customer', case when v_link.customer_id is null then 'on' else '' end, true);
  v_order := public._create_order(v_link.branch_id, v_customer, 'link', p_lines,
                                  case when v_matched
                                       then 'CHECK: ordered without login; the phone matches this customer. '
                                       else '' end
                                  || 'Order link. Name given: ' || v_name || ', phone: ' || v_phone,
                                  v_link.created_by_staff_id, null);
  perform set_config('henix.unverified_customer', '', true);
  update public.orders set public_name = v_name where id = v_order;
  update public.order_links set order_id = v_order, customer_id = v_customer,
         expires_at = greatest(expires_at, now() + interval '30 days')
   where id = v_link.id;
  return public._public_order(v_order);
end $$;

-- public_order_link (0047): the product list is priced for the link's customer (if any).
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
    'products', public._shop_products_for(v_link.branch_id, v_link.customer_id));
end $$;

-- public_customer_page (0035): the product list is priced for this customer.
create or replace function public.public_customer_page(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v public.customers; b public.branches; pg public.customer_pages;
begin
  if p_token is null or length(p_token) < 40 then return null; end if;
  select * into pg from public.customer_pages where token = p_token and created_at > now() - interval '365 days';
  if pg.customer_id is null then return null; end if;
  select * into v from public.customers where id = pg.customer_id and is_active;
  if v.id is null then return null; end if;
  select * into b from public.branches where id = v.branch_id and is_active;
  if b.id is null then return null; end if;
  return jsonb_build_object(
    'customer', jsonb_build_object('name', v.name, 'phone', v.phone, 'location', v.location,
                                   'whatsapp_confirmed', v.whatsapp_confirmed_at is not null),
    'branch', jsonb_build_object('code', b.code, 'name', b.name, 'currency', b.currency, 'address', b.address,
                                 'phone', b.phone, 'whatsapp', case when b.whatsapp_enabled then b.whatsapp_number end),
    'products', public._shop_products_for(b.id, v.id),
    'orders', coalesce((
      select jsonb_agg(jsonb_build_object('number', o.number, 'status', o.status, 'ordered_at', o.ordered_at,
                                          'currency', o.currency, 'total_minor', public.order_total(o.id),
                                          'link', (select l.token from public.order_links l
                                                    where l.order_id = o.id and l.expires_at > now() and l.revoked_at is null
                                                    order by l.created_at desc limit 1))
                       order by o.ordered_at desc)
      from (select * from public.orders o2
             where o2.customer_id = v.id
               and (pg.trusted or exists (select 1 from public.order_links l2
                                           where l2.order_id = o2.id and l2.from_customer_page))
             order by o2.ordered_at desc limit 30) o), '[]'::jsonb));
end $$;
