-- Phase 1: products, receiving, lots, the stock ledger and stock counts.

create table public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  name_so text,
  bag_size_kg numeric(6,2) not null check (bag_size_kg > 0),
  import_name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (import_name, bag_size_kg)
);

create table public.product_prices (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id),
  branch_id uuid not null references public.branches(id),
  price_minor bigint not null check (price_minor >= 0),
  currency text not null check (currency in ('USD', 'KES')),
  valid_from timestamptz not null default now(),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.product_prices (product_id, branch_id, valid_from desc);

create table public.product_branch_settings (
  product_id uuid not null references public.products(id),
  branch_id uuid not null references public.branches(id),
  reorder_level_bags int not null default 0 check (reorder_level_bags >= 0),
  is_sold_here boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (product_id, branch_id)
);

create type public.import_status as enum ('parsed', 'receipt_created', 'discarded');
create type public.receipt_status as enum ('draft', 'posted');
create type public.receipt_source as enum ('import', 'manual');
create type public.stock_reason as enum
  ('receipt', 'dispatch', 'count_adjust', 'damage', 'return', 'transfer_in', 'transfer_out');

create table public.receipts (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  number text unique,
  received_on date not null default current_date,
  from_branch_id uuid references public.branches(id),
  from_location text not null default 'Ngong',
  truck_plate text,
  driver_name text,
  waybill_ref text,
  date_loaded date,
  note text,
  source public.receipt_source not null default 'manual',
  status public.receipt_status not null default 'draft',
  created_by uuid default auth.uid(),
  posted_at timestamptz,
  posted_by uuid,
  created_at timestamptz not null default now()
);
create index on public.receipts (branch_id, created_at desc);

create table public.import_batches (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  file_name text not null,
  file_hash text not null,
  storage_path text,
  uploaded_by uuid default auth.uid(),
  row_count int not null default 0,
  error_count int not null default 0,
  status public.import_status not null default 'parsed',
  receipt_id uuid references public.receipts(id),
  rows jsonb not null default '[]',
  created_at timestamptz not null default now()
);
create index on public.import_batches (branch_id, file_hash);

create table public.finished_lots (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  product_id uuid not null references public.products(id),
  lot_no text not null unique,
  batch_no text,
  received_on date not null,
  bags_initial int not null check (bags_initial >= 0),
  cost_per_bag_minor bigint not null check (cost_per_bag_minor >= 0),
  currency text not null check (currency in ('USD', 'KES')),
  source_receipt_line_id uuid,
  created_at timestamptz not null default now()
);
create index on public.finished_lots (branch_id, product_id, received_on);

create table public.receipt_lines (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null references public.receipts(id) on delete cascade,
  branch_id uuid not null references public.branches(id),
  product_id uuid not null references public.products(id),
  bags_expected int not null default 0 check (bags_expected >= 0),
  bags_received int check (bags_received >= 0),
  cost_per_bag_minor bigint not null default 0 check (cost_per_bag_minor >= 0),
  currency text not null check (currency in ('USD', 'KES')),
  batch_no text,
  finished_lot_id uuid references public.finished_lots(id),
  created_at timestamptz not null default now()
);
create index on public.receipt_lines (receipt_id);
alter table public.finished_lots add constraint finished_lots_receipt_line_fk
  foreign key (source_receipt_line_id) references public.receipt_lines(id);

create table public.stock_moves (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  product_id uuid not null references public.products(id),
  lot_id uuid not null references public.finished_lots(id),
  qty_bags int not null check (qty_bags <> 0),
  reason public.stock_reason not null,
  ref_table text,
  ref_id uuid,
  at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.stock_moves (branch_id, product_id);
create index on public.stock_moves (lot_id);
create index on public.stock_moves (ref_table, ref_id);

create table public.stock_counts (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  counted_on date not null default current_date,
  product_id uuid not null references public.products(id),
  lot_id uuid references public.finished_lots(id),
  system_bags int,
  counted_bags int not null check (counted_bags >= 0),
  note text,
  created_by uuid default auth.uid(),
  posted_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- ledger is append-only
create or replace function public.forbid_change() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = '42501';
end $$;
create trigger stock_moves_append_only before update or delete on public.stock_moves
  for each row execute function public.forbid_change();
create trigger stock_moves_no_truncate before truncate on public.stock_moves
  for each statement execute function public.forbid_change();
revoke insert, update, delete, truncate on public.stock_moves from anon, authenticated, service_role;
revoke insert, update, delete, truncate on public.finished_lots from anon, authenticated, service_role;

-- posted receipts and their lines are frozen
create or replace function public.receipt_guard() returns trigger language plpgsql as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.status = 'posted' then
    raise exception 'receipt is posted and cannot change' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger receipts_guard before update or delete on public.receipts
  for each row execute function public.receipt_guard();

create or replace function public.receipt_line_guard() returns trigger language plpgsql as $$
declare v_status public.receipt_status;
begin
  select status into v_status from public.receipts
   where id = coalesce(new.receipt_id, old.receipt_id);
  if v_status = 'posted' then
    raise exception 'receipt is posted and cannot change' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  -- the line always carries its receipt's branch
  new.branch_id := (select branch_id from public.receipts where id = new.receipt_id);
  return new;
end $$;
create trigger receipt_lines_guard before insert or update or delete on public.receipt_lines
  for each row execute function public.receipt_line_guard();

create or replace function public.receipt_set_number() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.number is null then new.number := public.next_doc_number(new.branch_id, 'RCV'); end if;
  return new;
end $$;
create trigger receipts_number before insert on public.receipts
  for each row execute function public.receipt_set_number();

create or replace function public.stock_count_guard() returns trigger language plpgsql as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.posted_at is not null then
    raise exception 'stock count is posted and cannot change' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger stock_counts_guard before update or delete on public.stock_counts
  for each row execute function public.stock_count_guard();

-- ---------------------------------------------------------------- views
create view public.current_prices with (security_invoker = true) as
select distinct on (pp.product_id, pp.branch_id)
  pp.product_id, pp.branch_id, pp.price_minor, pp.currency, pp.valid_from
from public.product_prices pp
where pp.valid_from <= now()
order by pp.product_id, pp.branch_id, pp.valid_from desc;

create view public.stock_by_lot with (security_invoker = true) as
select l.id as lot_id, l.branch_id, l.product_id, l.lot_no, l.batch_no, l.received_on,
       l.bags_initial, l.cost_per_bag_minor, l.currency,
       coalesce((select sum(m.qty_bags) from public.stock_moves m where m.lot_id = l.id), 0)::int as bags
from public.finished_lots l;

create view public.stock_by_product with (security_invoker = true) as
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
where p.is_active and b.kind = 'sales' and coalesce(pbs.is_sold_here, true)
  and public.auth_in_branch(b.id);

-- ---------------------------------------------------------------- import -> draft receipt
-- Existing batch with the same file in this branch (for the "same file twice" warning).
create or replace function public.import_duplicate_of(p_branch uuid, p_hash text) returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.import_batches
  where branch_id = p_branch and file_hash = p_hash and status <> 'discarded'
    and public.auth_in_branch(p_branch)
  order by created_at limit 1
$$;

-- Re-checks every row in the database (the client may not be trusted), then creates
-- one draft receipt. Does not touch stock. Calling it twice returns the same receipt.
create or replace function public.create_receipt_from_import(p_batch uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_batch public.import_batches;
  v_receipt uuid;
  v_row jsonb;
  v_first jsonb;
  v_currency text;
  v_bad int := 0;
begin
  select * into v_batch from public.import_batches where id = p_batch for update;
  if v_batch.id is null then raise exception 'import not found'; end if;
  perform public.require_role(array['owner','storekeeper']::public.app_role[], v_batch.branch_id);
  if v_batch.status = 'receipt_created' then return v_batch.receipt_id; end if;
  if v_batch.status = 'discarded' then raise exception 'import was discarded'; end if;

  select currency into v_currency from public.branches where id = v_batch.branch_id;

  for v_row in select * from jsonb_array_elements(v_batch.rows) loop
    continue when coalesce((v_row ->> 'skip')::boolean, false);
    if v_first is null then v_first := v_row; end if;
    if (v_row ->> 'product_id') is null
       or not exists (select 1 from public.products where id = (v_row ->> 'product_id')::uuid and is_active)
       or coalesce(v_row ->> 'bags', '') !~ '^[0-9]+$' or (v_row ->> 'bags')::int <= 0
       or coalesce(v_row ->> 'cost_minor', '0') !~ '^[0-9]+$' then
      v_bad := v_bad + 1;
    end if;
  end loop;

  if v_first is null then raise exception 'no rows to receive'; end if;
  if v_bad > 0 then raise exception '% row(s) still have errors: fix or skip them', v_bad; end if;

  insert into public.receipts (branch_id, received_on, from_location, truck_plate, driver_name,
                               waybill_ref, date_loaded, source, note)
  values (v_batch.branch_id, current_date, 'Ngong', v_first ->> 'truck_plate', v_first ->> 'driver',
          v_first ->> 'waybill_ref', nullif(v_first ->> 'date_loaded', '')::date, 'import',
          'Import: ' || v_batch.file_name)
  returning id into v_receipt;

  insert into public.receipt_lines (receipt_id, branch_id, product_id, bags_expected, bags_received,
                                    cost_per_bag_minor, currency, batch_no)
  select v_receipt, v_batch.branch_id, (r ->> 'product_id')::uuid, (r ->> 'bags')::int,
         (r ->> 'bags')::int, coalesce((r ->> 'cost_minor')::bigint, 0),
         coalesce(nullif(r ->> 'currency', ''), v_currency), nullif(r ->> 'batch_no', '')
  from jsonb_array_elements(v_batch.rows) r
  where not coalesce((r ->> 'skip')::boolean, false);

  update public.import_batches set status = 'receipt_created', receipt_id = v_receipt where id = p_batch;
  return v_receipt;
end $$;

-- Post: one lot per line with bags, one receipt move per lot, receipt frozen. Idempotent.
create or replace function public.post_receipt(p_receipt uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_rec public.receipts;
  v_line public.receipt_lines;
  v_lot uuid;
  v_i int := 0;
begin
  select * into v_rec from public.receipts where id = p_receipt for update;
  if v_rec.id is null then raise exception 'receipt not found'; end if;
  perform public.require_role(array['owner','storekeeper']::public.app_role[], v_rec.branch_id);
  if v_rec.status = 'posted' then return p_receipt; end if;   -- posting twice changes stock once

  if not exists (select 1 from public.receipt_lines where receipt_id = p_receipt) then
    raise exception 'receipt has no lines';
  end if;
  if exists (select 1 from public.receipt_lines where receipt_id = p_receipt and bags_received is null) then
    raise exception 'type the counted bags on every line';
  end if;

  for v_line in select * from public.receipt_lines where receipt_id = p_receipt order by created_at, id loop
    v_i := v_i + 1;
    continue when v_line.bags_received = 0;
    insert into public.finished_lots (branch_id, product_id, lot_no, batch_no, received_on, bags_initial,
                                      cost_per_bag_minor, currency, source_receipt_line_id)
    values (v_rec.branch_id, v_line.product_id, v_rec.number || '-' || lpad(v_i::text, 2, '0'),
            v_line.batch_no, v_rec.received_on, v_line.bags_received, v_line.cost_per_bag_minor,
            v_line.currency, v_line.id)
    returning id into v_lot;
    update public.receipt_lines set finished_lot_id = v_lot where id = v_line.id;
    insert into public.stock_moves (branch_id, product_id, lot_id, qty_bags, reason, ref_table, ref_id)
    values (v_rec.branch_id, v_line.product_id, v_lot, v_line.bags_received, 'receipt', 'receipts', p_receipt);
  end loop;

  update public.receipts set status = 'posted', posted_at = now(), posted_by = auth.uid() where id = p_receipt;
  return p_receipt;
end $$;

-- Post a stock count: the difference becomes count_adjust moves.
-- With a lot: one move on that lot. Without a lot: shortage taken from the oldest lots,
-- surplus added to the newest lot.
create or replace function public.post_stock_count(p_count uuid) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_c public.stock_counts;
  v_system int;
  v_diff int;
  v_left int;
  v_lot record;
  v_take int;
begin
  select * into v_c from public.stock_counts where id = p_count for update;
  if v_c.id is null then raise exception 'count not found'; end if;
  perform public.require_role(array['owner','storekeeper']::public.app_role[], v_c.branch_id);
  if v_c.posted_at is not null then return 0; end if;

  -- lock the lots of this product so the figure cannot move under us
  perform 1 from public.finished_lots
   where branch_id = v_c.branch_id and product_id = v_c.product_id for update;

  if v_c.lot_id is not null then
    select coalesce(sum(qty_bags), 0) into v_system from public.stock_moves where lot_id = v_c.lot_id;
  else
    select coalesce(sum(qty_bags), 0) into v_system from public.stock_moves
     where branch_id = v_c.branch_id and product_id = v_c.product_id;
  end if;
  v_diff := v_c.counted_bags - v_system;

  if v_diff <> 0 and v_c.lot_id is not null then
    insert into public.stock_moves (branch_id, product_id, lot_id, qty_bags, reason, ref_table, ref_id)
    values (v_c.branch_id, v_c.product_id, v_c.lot_id, v_diff, 'count_adjust', 'stock_counts', p_count);
  elsif v_diff > 0 then
    select l.id into v_lot from public.finished_lots l
     where l.branch_id = v_c.branch_id and l.product_id = v_c.product_id
     order by l.received_on desc, l.created_at desc limit 1;
    if v_lot.id is null then raise exception 'no lot to add counted bags to: receive the stock first'; end if;
    insert into public.stock_moves (branch_id, product_id, lot_id, qty_bags, reason, ref_table, ref_id)
    values (v_c.branch_id, v_c.product_id, v_lot.id, v_diff, 'count_adjust', 'stock_counts', p_count);
  elsif v_diff < 0 then
    v_left := -v_diff;
    for v_lot in
      select s.lot_id, s.bags from public.stock_by_lot s
      where s.branch_id = v_c.branch_id and s.product_id = v_c.product_id and s.bags > 0
      order by s.received_on, s.lot_no loop
      exit when v_left = 0;
      v_take := least(v_left, v_lot.bags);
      insert into public.stock_moves (branch_id, product_id, lot_id, qty_bags, reason, ref_table, ref_id)
      values (v_c.branch_id, v_c.product_id, v_lot.lot_id, -v_take, 'count_adjust', 'stock_counts', p_count);
      v_left := v_left - v_take;
    end loop;
  end if;

  update public.stock_counts set system_bags = v_system, posted_at = now() where id = p_count;
  return v_diff;
end $$;

-- ---------------------------------------------------------------- audit
create trigger audit after insert or update or delete on public.products
  for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.product_prices
  for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.product_branch_settings
  for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.receipts
  for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.receipt_lines
  for each row execute function public.audit_row();
create trigger audit after insert on public.stock_moves
  for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.stock_counts
  for each row execute function public.audit_row();

-- ---------------------------------------------------------------- RLS
alter table public.products enable row level security;
alter table public.product_prices enable row level security;
alter table public.product_branch_settings enable row level security;
alter table public.import_batches enable row level security;
alter table public.receipts enable row level security;
alter table public.receipt_lines enable row level security;
alter table public.finished_lots enable row level security;
alter table public.stock_moves enable row level security;
alter table public.stock_counts enable row level security;

create policy products_read on public.products for select to authenticated using (public.auth_is_active());
create policy products_owner on public.products for all to authenticated
  using (public.auth_is_owner()) with check (public.auth_is_owner());
create policy prices_read on public.product_prices for select to authenticated using (public.auth_is_active());
create policy prices_owner on public.product_prices for all to authenticated
  using (public.auth_is_owner()) with check (public.auth_is_owner());
create policy pbs_read on public.product_branch_settings for select to authenticated using (public.auth_is_active());
create policy pbs_owner on public.product_branch_settings for all to authenticated
  using (public.auth_is_owner()) with check (public.auth_is_owner());

-- receiving group: owner+storekeeper RW, clerk R, accountant with stock R
do $$
declare t text;
begin
  foreach t in array array['import_batches', 'receipts', 'receipt_lines', 'stock_counts'] loop
    execute format($f$
      create policy %1$s_read on public.%1$s for select to authenticated using (
        public.auth_can(array['owner','storekeeper','sales_clerk']::public.app_role[], branch_id)
        or public.auth_accountant_can('stock', branch_id));
      create policy %1$s_write on public.%1$s for insert to authenticated
        with check (public.auth_can(array['owner','storekeeper']::public.app_role[], branch_id));
      create policy %1$s_update on public.%1$s for update to authenticated
        using (public.auth_can(array['owner','storekeeper']::public.app_role[], branch_id))
        with check (public.auth_can(array['owner','storekeeper']::public.app_role[], branch_id));
      create policy %1$s_delete on public.%1$s for delete to authenticated
        using (public.auth_can(array['owner','storekeeper']::public.app_role[], branch_id));
    $f$, t);
  end loop;
  foreach t in array array['finished_lots', 'stock_moves'] loop
    execute format($f$
      create policy %1$s_read on public.%1$s for select to authenticated using (
        public.auth_can(array['owner','storekeeper','sales_clerk']::public.app_role[], branch_id)
        or public.auth_accountant_can('stock', branch_id));
    $f$, t);
  end loop;
end $$;

revoke all on public.products, public.product_prices, public.product_branch_settings,
  public.import_batches, public.receipts, public.receipt_lines, public.finished_lots,
  public.stock_moves, public.stock_counts from anon;
