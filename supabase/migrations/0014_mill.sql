-- Phase 5: the Ngong mill. Suppliers, raw material intake, raw store (kg, in the same
-- stock ledger), recipes, production batches. A batch turns raw kg into a finished lot.
-- Trace: finished lot -> batch -> consume moves -> deliveries -> suppliers.

alter table public.doc_numbers drop constraint doc_numbers_doc_type_check;
alter table public.doc_numbers add constraint doc_numbers_doc_type_check check (doc_type in
  ('EMP', 'RCV', 'ORD', 'DN', 'INV', 'PAY', 'CNT', 'GRN', 'SPY', 'BAT', 'LS'));

-- ---------------------------------------------------------------- master data
-- Materials are shared by all branches, like products.
create table public.materials (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  kind text not null default 'other'
    check (kind in ('grain', 'protein', 'byproduct', 'mineral', 'premix', 'other')),
  bag_kg numeric(6,2) check (bag_kg > 0),          -- usual sack size, to show kg as bags
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.material_branch_settings (
  material_id uuid not null references public.materials(id),
  branch_id uuid not null references public.branches(id),
  reorder_level_kg int not null default 0 check (reorder_level_kg >= 0),
  created_at timestamptz not null default now(),
  primary key (material_id, branch_id)
);

create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  name text not null,
  kind text not null default 'farmer'
    check (kind in ('farmer', 'farmer_group', 'trader', 'importer', 'manufacturer')),
  phone text,
  location text,
  note text,
  is_active boolean not null default true,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.suppliers (branch_id, name);

create table public.supplier_prices (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  supplier_id uuid not null references public.suppliers(id),
  material_id uuid not null references public.materials(id),
  price_per_kg_minor bigint not null check (price_per_kg_minor >= 0),
  currency text not null check (currency in ('USD', 'KES')),
  valid_from timestamptz not null default now(),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.supplier_prices (supplier_id, material_id, valid_from desc);

-- ---------------------------------------------------------------- intake
create table public.deliveries (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  number text unique,
  received_on date not null default current_date,
  supplier_id uuid not null references public.suppliers(id),
  material_id uuid not null references public.materials(id),
  vehicle_plate text,
  ticket_ref text,
  gross_kg int not null check (gross_kg > 0),
  tare_kg int not null default 0 check (tare_kg >= 0),
  net_kg int generated always as (gross_kg - tare_kg) stored,
  bag_count int check (bag_count >= 0),
  moisture_pct numeric(4,1) check (moisture_pct between 0 and 100),
  grade text,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  price_per_kg_minor bigint check (price_per_kg_minor >= 0),
  currency text check (currency in ('USD', 'KES')),
  value_minor bigint check (value_minor >= 0),
  decision_note text,
  decided_by uuid,
  decided_at timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (gross_kg > tare_kg)
);
create index on public.deliveries (branch_id, received_on desc);
create index on public.deliveries (supplier_id);

create table public.supplier_payments (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  number text unique,
  supplier_id uuid not null references public.suppliers(id),
  paid_on date not null default current_date,
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null check (currency in ('USD', 'KES')),
  method public.payment_method not null,
  reference text,
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.supplier_payments (supplier_id);

-- ---------------------------------------------------------------- recipes and batches
create table public.recipes (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  product_id uuid not null references public.products(id),
  version int not null default 1 check (version > 0),
  is_active boolean not null default true,
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (branch_id, product_id, version)
);

create table public.recipe_lines (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references public.recipes(id) on delete cascade,
  branch_id uuid not null references public.branches(id),
  material_id uuid not null references public.materials(id),
  kg_per_tonne numeric(8,2) not null check (kg_per_tonne > 0),
  created_at timestamptz not null default now(),
  unique (recipe_id, material_id)
);

create table public.batches (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  number text unique,
  product_id uuid not null references public.products(id),
  recipe_id uuid references public.recipes(id),
  produced_on date not null default current_date,
  bags_out int not null check (bags_out > 0),
  status text not null default 'draft' check (status in ('draft', 'posted')),
  finished_lot_id uuid references public.finished_lots(id),
  cost_per_bag_minor bigint,
  note text,
  created_by uuid default auth.uid(),
  posted_by uuid,
  posted_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.batches (branch_id, produced_on desc);

create table public.batch_inputs (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.batches(id) on delete cascade,
  branch_id uuid not null references public.branches(id),
  material_id uuid not null references public.materials(id),
  qty_kg int not null check (qty_kg > 0),
  created_at timestamptz not null default now(),
  unique (batch_id, material_id)
);

alter table public.finished_lots add column batch_id uuid references public.batches(id);

-- ---------------------------------------------------------------- the ledger gains raw kg
alter table public.stock_moves alter column product_id drop not null;
alter table public.stock_moves alter column lot_id drop not null;
alter table public.stock_moves alter column qty_bags drop not null;
alter table public.stock_moves add column item_type text not null default 'finished'
  check (item_type in ('finished', 'raw'));
alter table public.stock_moves add column material_id uuid references public.materials(id);
alter table public.stock_moves add column delivery_id uuid references public.deliveries(id);
alter table public.stock_moves add column qty_kg int;
alter table public.stock_moves drop constraint stock_moves_qty_bags_check;
alter table public.stock_moves add constraint stock_moves_shape check (
  (item_type = 'finished' and product_id is not null and lot_id is not null and qty_bags is not null
     and qty_bags <> 0 and material_id is null and delivery_id is null and qty_kg is null)
  or
  (item_type = 'raw' and material_id is not null and delivery_id is not null and qty_kg is not null
     and qty_kg <> 0 and product_id is null and lot_id is null and qty_bags is null));
create index on public.stock_moves (delivery_id);
create index on public.stock_moves (branch_id, material_id);

-- ---------------------------------------------------------------- numbering and guards
create or replace function public.mill_set_number() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.number is null or new.number = '' then
    new.number := public.next_doc_number(new.branch_id, tg_argv[0]);
  end if;
  return new;
end $$;
create trigger set_number before insert on public.deliveries
  for each row execute function public.mill_set_number('GRN');
create trigger set_number before insert on public.supplier_payments
  for each row execute function public.mill_set_number('SPY');
create trigger set_number before insert on public.batches
  for each row execute function public.mill_set_number('BAT');

-- Only accept_delivery / reject_delivery / post_batch may change a status; decided or
-- posted rows are frozen.
create or replace function public.delivery_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'pending' or new.value_minor is not null or new.decided_at is not null then
      raise exception 'a new delivery starts as pending' using errcode = '42501';
    end if;
    return new;
  end if;
  if old.status <> 'pending' then
    raise exception 'delivery % is decided and cannot change', old.number using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if new.status <> old.status and coalesce(current_setting('henix.deciding', true), '') <> '1' then
    raise exception 'use accept or reject' using errcode = '42501';
  end if;
  if new.number <> old.number or new.branch_id <> old.branch_id then
    raise exception 'number and branch cannot change' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger deliveries_guard before insert or update or delete on public.deliveries
  for each row execute function public.delivery_guard();

create or replace function public.batch_guard() returns trigger language plpgsql as $$
declare v_status text;
begin
  if tg_table_name = 'batches' then
    if tg_op = 'INSERT' then
      if new.status <> 'draft' or new.finished_lot_id is not null then
        raise exception 'a new batch starts as draft' using errcode = '42501';
      end if;
      return new;
    end if;
    if old.status = 'posted' then
      raise exception 'batch % is posted and cannot change', old.number using errcode = '42501';
    end if;
    if tg_op = 'DELETE' then return old; end if;
    if new.status <> old.status and coalesce(current_setting('henix.deciding', true), '') <> '1' then
      raise exception 'use post batch' using errcode = '42501';
    end if;
    return new;
  end if;
  -- batch_inputs: only while the batch is a draft, and in the batch's branch
  select status into v_status from public.batches
   where id = case when tg_op = 'DELETE' then old.batch_id else new.batch_id end;
  if v_status = 'posted' then
    raise exception 'batch is posted and cannot change' using errcode = '42501';
  end if;
  if tg_op <> 'DELETE' and new.branch_id <> (select branch_id from public.batches where id = new.batch_id) then
    raise exception 'input branch must match the batch' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger batches_guard before insert or update or delete on public.batches
  for each row execute function public.batch_guard();
create trigger batch_inputs_guard before insert or update or delete on public.batch_inputs
  for each row execute function public.batch_guard();

-- a recipe used by a posted batch is frozen: make a new version instead
create or replace function public.recipe_guard() returns trigger language plpgsql as $$
declare v_recipe uuid := case when tg_op = 'DELETE' then old.recipe_id else new.recipe_id end;
begin
  if exists (select 1 from public.batches where recipe_id = v_recipe and status = 'posted') then
    raise exception 'recipe is used by a posted batch: make a new version' using errcode = '42501';
  end if;
  if tg_op <> 'DELETE' and new.branch_id <> (select branch_id from public.recipes where id = new.recipe_id) then
    raise exception 'line branch must match the recipe' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger recipe_lines_guard before insert or update or delete on public.recipe_lines
  for each row execute function public.recipe_guard();

create trigger supplier_payments_append_only before update or delete on public.supplier_payments
  for each row execute function public.forbid_change();
create trigger supplier_prices_append_only before update or delete on public.supplier_prices
  for each row execute function public.forbid_change();

do $$
declare t text;
begin
  foreach t in array array['materials', 'material_branch_settings', 'suppliers', 'supplier_prices',
    'deliveries', 'supplier_payments', 'recipes', 'recipe_lines', 'batches', 'batch_inputs'] loop
    execute format('create trigger audit after insert or update or delete on public.%I
      for each row execute function public.audit_row()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- posting functions
create or replace function public.accept_delivery(p_delivery uuid, p_price_per_kg_minor bigint, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v public.deliveries;
begin
  select * into v from public.deliveries where id = p_delivery for update;
  if v.id is null then raise exception 'delivery not found'; end if;
  perform public.require_role(array['owner']::public.app_role[], v.branch_id);
  if v.status = 'accepted' then return p_delivery; end if;     -- twice changes stock once
  if v.status <> 'pending' then raise exception 'delivery is already rejected'; end if;
  if p_price_per_kg_minor is null or p_price_per_kg_minor < 0 then raise exception 'type the price per kg'; end if;

  perform set_config('henix.deciding', '1', true);
  update public.deliveries set status = 'accepted', price_per_kg_minor = p_price_per_kg_minor,
    currency = (select currency from public.branches where id = v.branch_id),
    value_minor = v.net_kg::bigint * p_price_per_kg_minor,
    decision_note = nullif(trim(coalesce(p_note, '')), ''), decided_by = auth.uid(), decided_at = now()
  where id = p_delivery;
  perform set_config('henix.deciding', '', true);

  insert into public.stock_moves (branch_id, item_type, material_id, delivery_id, qty_kg, reason, ref_table, ref_id)
  values (v.branch_id, 'raw', v.material_id, v.id, v.net_kg, 'intake', 'deliveries', v.id);
  return p_delivery;
end $$;

create or replace function public.reject_delivery(p_delivery uuid, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v public.deliveries;
begin
  select * into v from public.deliveries where id = p_delivery for update;
  if v.id is null then raise exception 'delivery not found'; end if;
  perform public.require_role(array['owner']::public.app_role[], v.branch_id);
  if v.status = 'rejected' then return p_delivery; end if;
  if v.status <> 'pending' then raise exception 'delivery is already accepted'; end if;
  if trim(coalesce(p_note, '')) = '' then raise exception 'write why the delivery is rejected'; end if;
  perform set_config('henix.deciding', '1', true);
  update public.deliveries set status = 'rejected', decision_note = trim(p_note),
    decided_by = auth.uid(), decided_at = now() where id = p_delivery;
  perform set_config('henix.deciding', '', true);
  return p_delivery;
end $$;

-- Draft batch; with a recipe the inputs are filled in from it (the operator may change them).
create or replace function public.create_batch(p_branch uuid, p_product uuid, p_bags int,
  p_recipe uuid default null, p_produced_on date default current_date, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_kg numeric;
begin
  perform public.require_role(array['owner', 'production_operator']::public.app_role[], p_branch);
  if p_bags is null or p_bags <= 0 then raise exception 'type the bags produced'; end if;
  if p_recipe is not null and not exists (select 1 from public.recipes
      where id = p_recipe and branch_id = p_branch and product_id = p_product) then
    raise exception 'recipe does not belong to this product';
  end if;
  insert into public.batches (branch_id, product_id, recipe_id, produced_on, bags_out, note)
  values (p_branch, p_product, p_recipe, coalesce(p_produced_on, current_date), p_bags, nullif(trim(coalesce(p_note, '')), ''))
  returning id into v_id;
  if p_recipe is not null then
    select p_bags * bag_size_kg into v_kg from public.products where id = p_product;
    insert into public.batch_inputs (batch_id, branch_id, material_id, qty_kg)
    select v_id, p_branch, rl.material_id, greatest(1, round(rl.kg_per_tonne * v_kg / 1000))::int
    from public.recipe_lines rl where rl.recipe_id = p_recipe;
  end if;
  return v_id;
end $$;

-- Post: raw kg leave the store (oldest delivery first), the bags become a finished lot.
create or replace function public.post_batch(p_batch uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v public.batches;
  v_in record; v_lot record;
  v_need int; v_take int; v_cost numeric := 0; v_have int;
  v_lot_id uuid; v_currency text; v_cpb bigint;
begin
  select * into v from public.batches where id = p_batch for update;
  if v.id is null then raise exception 'batch not found'; end if;
  perform public.require_role(array['owner', 'production_operator']::public.app_role[], v.branch_id);
  if v.status = 'posted' then return p_batch; end if;
  if not exists (select 1 from public.batch_inputs where batch_id = p_batch) then
    raise exception 'add the raw materials used';
  end if;
  select currency into v_currency from public.branches where id = v.branch_id;

  for v_in in select bi.*, m.name from public.batch_inputs bi join public.materials m on m.id = bi.material_id
              where bi.batch_id = p_batch order by m.name loop
    select coalesce(sum(qty_kg), 0) into v_have from public.stock_moves
     where branch_id = v.branch_id and item_type = 'raw' and material_id = v_in.material_id;
    if v_have < v_in.qty_kg then
      raise exception 'not enough % in store: % kg needed, % kg there', v_in.name, v_in.qty_kg, v_have;
    end if;
    v_need := v_in.qty_kg;
    for v_lot in
      select d.id, d.price_per_kg_minor, s.kg_left from public.deliveries d
      join lateral (select sum(m.qty_kg)::int as kg_left from public.stock_moves m where m.delivery_id = d.id) s on true
      where d.branch_id = v.branch_id and d.material_id = v_in.material_id and d.status = 'accepted' and s.kg_left > 0
      order by d.received_on, d.created_at
      for update of d
    loop
      exit when v_need = 0;
      v_take := least(v_need, v_lot.kg_left);
      insert into public.stock_moves (branch_id, item_type, material_id, delivery_id, qty_kg, reason, ref_table, ref_id)
      values (v.branch_id, 'raw', v_in.material_id, v_lot.id, -v_take, 'consume', 'batches', p_batch);
      v_cost := v_cost + v_take::numeric * coalesce(v_lot.price_per_kg_minor, 0);
      v_need := v_need - v_take;
    end loop;
    if v_need > 0 then raise exception 'not enough % in store', v_in.name; end if;
  end loop;

  v_cpb := round(v_cost / v.bags_out)::bigint;
  insert into public.finished_lots (branch_id, product_id, lot_no, batch_no, received_on, bags_initial,
                                    cost_per_bag_minor, currency, batch_id)
  values (v.branch_id, v.product_id, v.number, v.number, v.produced_on, v.bags_out, v_cpb, v_currency, v.id)
  returning id into v_lot_id;
  insert into public.stock_moves (branch_id, product_id, lot_id, qty_bags, reason, ref_table, ref_id)
  values (v.branch_id, v.product_id, v_lot_id, v.bags_out, 'produce', 'batches', p_batch);

  perform set_config('henix.deciding', '1', true);
  update public.batches set status = 'posted', finished_lot_id = v_lot_id, cost_per_bag_minor = v_cpb,
    posted_by = auth.uid(), posted_at = now() where id = p_batch;
  perform set_config('henix.deciding', '', true);
  return p_batch;
end $$;

create or replace function public.pay_supplier(p_supplier uuid, p_amount_minor bigint,
  p_method public.payment_method, p_reference text default null, p_note text default null,
  p_paid_on date default current_date)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_branch uuid; v_id uuid;
begin
  select branch_id into v_branch from public.suppliers where id = p_supplier;
  if v_branch is null then raise exception 'supplier not found'; end if;
  perform public.require_role(array['owner']::public.app_role[], v_branch);
  if p_amount_minor is null or p_amount_minor <= 0 then raise exception 'type the amount'; end if;
  insert into public.supplier_payments (branch_id, supplier_id, paid_on, amount_minor, currency, method, reference, note)
  values (v_branch, p_supplier, coalesce(p_paid_on, current_date), p_amount_minor,
          (select currency from public.branches where id = v_branch), p_method,
          nullif(trim(coalesce(p_reference, '')), ''), nullif(trim(coalesce(p_note, '')), ''))
  returning id into v_id;
  return v_id;
end $$;

revoke execute on function public.accept_delivery(uuid, bigint, text), public.reject_delivery(uuid, text),
  public.create_batch(uuid, uuid, int, uuid, date, text), public.post_batch(uuid),
  public.pay_supplier(uuid, bigint, public.payment_method, text, text, date) from public, anon;
grant execute on function public.accept_delivery(uuid, bigint, text), public.reject_delivery(uuid, text),
  public.create_batch(uuid, uuid, int, uuid, date, text), public.post_batch(uuid),
  public.pay_supplier(uuid, bigint, public.payment_method, text, text, date) to authenticated;
revoke execute on function public.mill_set_number(), public.delivery_guard(), public.batch_guard(),
  public.recipe_guard() from public, anon, authenticated;

-- ---------------------------------------------------------------- views
create view public.raw_by_delivery with (security_invoker = true) as
select d.id as delivery_id, d.branch_id, d.number, d.received_on, d.material_id, m.name as material,
       d.supplier_id, s.name as supplier, d.net_kg, d.price_per_kg_minor, d.currency,
       coalesce((select sum(x.qty_kg) from public.stock_moves x where x.delivery_id = d.id), 0)::int as kg_left
from public.deliveries d
join public.materials m on m.id = d.material_id
join public.suppliers s on s.id = d.supplier_id
where d.status = 'accepted';

create view public.raw_stock with (security_invoker = true) as
select b.id as branch_id, m.id as material_id, m.name, m.kind, m.bag_kg,
       coalesce(s.kg, 0)::int as kg,
       coalesce(mbs.reorder_level_kg, 0) as reorder_level_kg,
       coalesce(s.kg, 0) <= coalesce(mbs.reorder_level_kg, 0) as is_low
from public.branches b
cross join public.materials m
left join public.material_branch_settings mbs on mbs.material_id = m.id and mbs.branch_id = b.id
left join lateral (select sum(x.qty_kg) as kg from public.stock_moves x
                   where x.branch_id = b.id and x.material_id = m.id) s on true
where m.is_active and b.kind = 'mill' and public.auth_in_branch(b.id);

create view public.supplier_balances with (security_invoker = true) as
select s.id as supplier_id, s.branch_id, s.name, s.kind, s.phone, s.location, s.is_active,
       b.currency,
       coalesce(d.value, 0)::bigint as delivered_minor,
       coalesce(p.paid, 0)::bigint as paid_minor,
       (coalesce(d.value, 0) - coalesce(p.paid, 0))::bigint as owed_minor,
       d.last_delivery
from public.suppliers s
join public.branches b on b.id = s.branch_id
left join lateral (select sum(value_minor) as value, max(received_on) as last_delivery
                   from public.deliveries where supplier_id = s.id and status = 'accepted') d on true
left join lateral (select sum(amount_minor) as paid from public.supplier_payments where supplier_id = s.id) p on true;

create view public.mill_stock_by_product with (security_invoker = true) as
select l.branch_id, l.product_id, p.name, p.bag_size_kg, sum(s.bags)::int as bags
from public.finished_lots l
join public.products p on p.id = l.product_id
join lateral (select coalesce(sum(m.qty_bags), 0) as bags from public.stock_moves m where m.lot_id = l.id) s on true
join public.branches b on b.id = l.branch_id and b.kind = 'mill'
group by l.branch_id, l.product_id, p.name, p.bag_size_kg;

-- A bag's story, for any lot the caller may see: lot -> batch -> raw lots -> suppliers.
create or replace function public.trace_lot(p_lot_no text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_lot public.finished_lots; v_batch public.batches; v_out jsonb;
begin
  select * into v_lot from public.finished_lots where lot_no = p_lot_no or batch_no = p_lot_no
   order by (lot_no = p_lot_no) desc, created_at limit 1;
  if v_lot.id is null then return null; end if;
  if not (public.auth_in_branch(v_lot.branch_id) and public.auth_role() <> 'accountant'
          or public.auth_accountant_can('mill', v_lot.branch_id)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into v_batch from public.batches
   where id = v_lot.batch_id or (v_lot.batch_id is null and number = v_lot.batch_no) limit 1;
  select jsonb_build_object(
    'lot', jsonb_build_object('lot_no', v_lot.lot_no, 'branch', (select code from public.branches where id = v_lot.branch_id),
            'product', (select name from public.products where id = v_lot.product_id),
            'received_on', v_lot.received_on, 'bags', v_lot.bags_initial),
    'batch', case when v_batch.id is null then null else jsonb_build_object(
            'number', v_batch.number, 'produced_on', v_batch.produced_on, 'bags', v_batch.bags_out,
            'recipe_version', (select version from public.recipes where id = v_batch.recipe_id)) end,
    'inputs', coalesce((select jsonb_agg(jsonb_build_object(
            'material', m.name, 'kg', -x.qty_kg, 'delivery', d.number, 'received_on', d.received_on,
            'supplier', s.name, 'location', s.location, 'moisture', d.moisture_pct, 'grade', d.grade)
            order by m.name, d.received_on)
          from public.stock_moves x
          join public.deliveries d on d.id = x.delivery_id
          join public.materials m on m.id = x.material_id
          join public.suppliers s on s.id = d.supplier_id
          where x.ref_table = 'batches' and x.ref_id = v_batch.id and x.reason = 'consume'), '[]'::jsonb))
  into v_out;
  return v_out;
end $$;
revoke execute on function public.trace_lot(text) from public, anon;
grant execute on function public.trace_lot(text) to authenticated;

-- ---------------------------------------------------------------- RLS
alter table public.materials enable row level security;
alter table public.material_branch_settings enable row level security;
alter table public.suppliers enable row level security;
alter table public.supplier_prices enable row level security;
alter table public.deliveries enable row level security;
alter table public.supplier_payments enable row level security;
alter table public.recipes enable row level security;
alter table public.recipe_lines enable row level security;
alter table public.batches enable row level security;
alter table public.batch_inputs enable row level security;

create policy materials_read on public.materials for select to authenticated using (public.auth_is_active());
create policy materials_owner on public.materials for all to authenticated
  using (public.auth_is_owner()) with check (public.auth_is_owner());
create policy mbs_read on public.material_branch_settings for select to authenticated using (public.auth_in_branch(branch_id));
create policy mbs_owner on public.material_branch_settings for all to authenticated
  using (public.auth_is_owner()) with check (public.auth_is_owner());

-- suppliers: mill staff read; owner and storekeeper keep the register
create policy suppliers_read on public.suppliers for select to authenticated using (
  public.auth_can(array['owner','storekeeper','gate_clerk']::public.app_role[], branch_id)
  or public.auth_accountant_can('mill', branch_id));
create policy suppliers_write on public.suppliers for insert to authenticated
  with check (public.auth_can(array['owner','storekeeper']::public.app_role[], branch_id));
create policy suppliers_update on public.suppliers for update to authenticated
  using (public.auth_can(array['owner','storekeeper']::public.app_role[], branch_id))
  with check (public.auth_can(array['owner','storekeeper']::public.app_role[], branch_id));

create policy supplier_prices_read on public.supplier_prices for select to authenticated using (
  public.auth_can(array['owner','storekeeper']::public.app_role[], branch_id)
  or public.auth_accountant_can('mill', branch_id));
create policy supplier_prices_write on public.supplier_prices for insert to authenticated
  with check (public.auth_can(array['owner']::public.app_role[], branch_id));

-- deliveries: the gate records and may fix a pending one; the owner decides (functions)
create policy deliveries_read on public.deliveries for select to authenticated using (
  public.auth_can(array['owner','storekeeper','gate_clerk','production_operator']::public.app_role[], branch_id)
  or public.auth_accountant_can('mill', branch_id));
create policy deliveries_write on public.deliveries for insert to authenticated
  with check (public.auth_can(array['owner','storekeeper','gate_clerk']::public.app_role[], branch_id));
create policy deliveries_update on public.deliveries for update to authenticated
  using (public.auth_can(array['owner','storekeeper','gate_clerk']::public.app_role[], branch_id))
  with check (public.auth_can(array['owner','storekeeper','gate_clerk']::public.app_role[], branch_id));
create policy deliveries_delete on public.deliveries for delete to authenticated
  using (public.auth_can(array['owner','storekeeper','gate_clerk']::public.app_role[], branch_id));

create policy supplier_payments_read on public.supplier_payments for select to authenticated using (
  public.auth_can(array['owner']::public.app_role[], branch_id) or public.auth_accountant_can('mill', branch_id));

do $$
declare t text;
begin
  foreach t in array array['recipes', 'recipe_lines'] loop
    execute format($f$
      create policy %1$s_read on public.%1$s for select to authenticated using (
        public.auth_can(array['owner','storekeeper','production_operator']::public.app_role[], branch_id));
      create policy %1$s_write on public.%1$s for all to authenticated
        using (public.auth_can(array['owner']::public.app_role[], branch_id))
        with check (public.auth_can(array['owner']::public.app_role[], branch_id));
    $f$, t);
  end loop;
  foreach t in array array['batches', 'batch_inputs'] loop
    execute format($f$
      create policy %1$s_read on public.%1$s for select to authenticated using (
        public.auth_can(array['owner','storekeeper','production_operator']::public.app_role[], branch_id)
        or public.auth_accountant_can('mill', branch_id));
      create policy %1$s_write on public.%1$s for all to authenticated
        using (public.auth_can(array['owner','production_operator']::public.app_role[], branch_id))
        with check (public.auth_can(array['owner','production_operator']::public.app_role[], branch_id));
    $f$, t);
  end loop;
end $$;

-- mill staff read the ledger and lots of their own branch
create policy stock_moves_mill_read on public.stock_moves for select to authenticated using (
  public.auth_can(array['gate_clerk','production_operator']::public.app_role[], branch_id)
  or public.auth_accountant_can('mill', branch_id));
create policy finished_lots_mill_read on public.finished_lots for select to authenticated using (
  public.auth_can(array['gate_clerk','production_operator']::public.app_role[], branch_id)
  or public.auth_accountant_can('mill', branch_id));

revoke all on public.materials, public.material_branch_settings, public.suppliers, public.supplier_prices,
  public.deliveries, public.supplier_payments, public.recipes, public.recipe_lines, public.batches,
  public.batch_inputs from anon;
revoke insert, update, delete, truncate on public.supplier_payments from authenticated;
