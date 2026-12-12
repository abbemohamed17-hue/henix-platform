-- Phase 5 step 4: a truck from the mill to a sales branch. Ngong loads lots (oldest first),
-- the bags leave Ngong's stock, and the sales branch gets a draft receipt to count and post.
-- The loading sheet (Excel) is produced from the shipment as the paper trail.

create table public.shipments (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),          -- the mill that loads
  number text unique,
  to_branch_id uuid not null references public.branches(id),
  receipt_id uuid references public.receipts(id),
  date_loaded date not null default current_date,
  truck_plate text not null,
  driver_name text,
  driver_phone text,
  waybill_ref text,
  rate_per_usd numeric(10,4) check (rate_per_usd > 0),             -- KES per USD, to price bags for the receiving branch
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.shipments (branch_id, created_at desc);

create table public.shipment_lines (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null references public.shipments(id),
  branch_id uuid not null references public.branches(id),
  product_id uuid not null references public.products(id),
  lot_id uuid not null references public.finished_lots(id),
  bags int not null check (bags > 0),
  cost_per_bag_minor bigint not null check (cost_per_bag_minor >= 0), -- in the receiving branch's currency
  currency text not null check (currency in ('USD', 'KES')),
  created_at timestamptz not null default now()
);
create index on public.shipment_lines (shipment_id);

create trigger set_number before insert on public.shipments
  for each row execute function public.mill_set_number('LS');
create trigger shipments_append_only before update or delete on public.shipments
  for each row execute function public.forbid_change();
create trigger shipment_lines_append_only before update or delete on public.shipment_lines
  for each row execute function public.forbid_change();
create trigger audit after insert on public.shipments for each row execute function public.audit_row();
create trigger audit after insert on public.shipment_lines for each row execute function public.audit_row();

-- p_lines: [{"product_id": "...", "bags": 200}, ...]. Lots are taken oldest first.
create or replace function public.ship_to_branch(p_from uuid, p_to uuid, p_truck text, p_driver text,
  p_driver_phone text, p_waybill text, p_rate_per_usd numeric, p_lines jsonb, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_from public.branches; v_to public.branches;
  v_ship uuid; v_rec uuid; v_num text; v_line jsonb; v_lot record;
  v_prod uuid; v_need int; v_take int; v_have int; v_cost bigint; v_name text;
begin
  perform public.require_role(array['owner', 'storekeeper']::public.app_role[], p_from);
  select * into v_from from public.branches where id = p_from;
  select * into v_to from public.branches where id = p_to;
  if v_from.kind is distinct from 'mill' then raise exception 'ship from a mill branch'; end if;
  if v_to.id is null or v_to.kind <> 'sales' or not v_to.is_active then raise exception 'pick an active sales branch'; end if;
  if trim(coalesce(p_truck, '')) = '' then raise exception 'type the truck plate'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'add the bags loaded'; end if;
  if v_to.currency <> v_from.currency and (p_rate_per_usd is null or p_rate_per_usd <= 0) then
    raise exception 'type the exchange rate';
  end if;

  insert into public.receipts (branch_id, from_branch_id, from_location, truck_plate, driver_name,
                               date_loaded, source)
  values (p_to, p_from, v_from.name, trim(p_truck), nullif(trim(coalesce(p_driver, '')), ''), current_date, 'transfer')
  returning id into v_rec;

  insert into public.shipments (branch_id, to_branch_id, receipt_id, truck_plate, driver_name, driver_phone, waybill_ref, rate_per_usd, note)
  values (p_from, p_to, v_rec, trim(p_truck), nullif(trim(coalesce(p_driver, '')), ''), nullif(trim(coalesce(p_driver_phone, '')), ''),
          nullif(trim(coalesce(p_waybill, '')), ''), p_rate_per_usd, nullif(trim(coalesce(p_note, '')), ''))
  returning id, number into v_ship, v_num;

  update public.receipts set waybill_ref = coalesce(nullif(trim(coalesce(p_waybill, '')), ''), v_num),
    note = 'Loaded at ' || v_from.name || ' on ' || v_num || '. Count the bags and post.'
  where id = v_rec;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_prod := (v_line ->> 'product_id')::uuid;
    v_need := (v_line ->> 'bags')::int;
    continue when coalesce(v_need, 0) <= 0;
    select name into v_name from public.products where id = v_prod;
    select coalesce(sum(m.qty_bags), 0) into v_have from public.stock_moves m
      where m.branch_id = p_from and m.product_id = v_prod;
    if v_have < v_need then
      raise exception 'not enough stock: % (% bags, % in store)', v_name, v_need, v_have;
    end if;
    for v_lot in
      select l.id, l.lot_no, l.cost_per_bag_minor, s.bags from public.finished_lots l
      join lateral (select sum(m.qty_bags)::int as bags from public.stock_moves m where m.lot_id = l.id) s on true
      where l.branch_id = p_from and l.product_id = v_prod and s.bags > 0
      order by l.received_on, l.created_at
      for update of l
    loop
      exit when v_need = 0;
      v_take := least(v_need, v_lot.bags);
      v_cost := case when v_to.currency = v_from.currency then v_lot.cost_per_bag_minor
                     else round(v_lot.cost_per_bag_minor / p_rate_per_usd)::bigint end;
      insert into public.shipment_lines (shipment_id, branch_id, product_id, lot_id, bags, cost_per_bag_minor, currency)
      values (v_ship, p_from, v_prod, v_lot.id, v_take, v_cost, v_to.currency);
      insert into public.stock_moves (branch_id, product_id, lot_id, qty_bags, reason, ref_table, ref_id)
      values (p_from, v_prod, v_lot.id, -v_take, 'transfer_out', 'shipments', v_ship);
      insert into public.receipt_lines (receipt_id, branch_id, product_id, bags_expected, cost_per_bag_minor, currency, batch_no)
      values (v_rec, p_to, v_prod, v_take, v_cost, v_to.currency, v_lot.lot_no);
      v_need := v_need - v_take;
    end loop;
  end loop;
  if not exists (select 1 from public.shipment_lines where shipment_id = v_ship) then
    raise exception 'add the bags loaded';
  end if;

  return v_ship;
end $$;
revoke execute on function public.ship_to_branch(uuid, uuid, text, text, text, text, numeric, jsonb, text) from public, anon;
grant execute on function public.ship_to_branch(uuid, uuid, text, text, text, text, numeric, jsonb, text) to authenticated;

alter table public.shipments enable row level security;
alter table public.shipment_lines enable row level security;
create policy shipments_read on public.shipments for select to authenticated using (
  public.auth_can(array['owner','storekeeper']::public.app_role[], branch_id)
  or public.auth_can(array['owner','storekeeper']::public.app_role[], to_branch_id)
  or public.auth_accountant_can('mill', branch_id));
create policy shipment_lines_read on public.shipment_lines for select to authenticated using (
  public.auth_can(array['owner','storekeeper']::public.app_role[], branch_id)
  or public.auth_accountant_can('mill', branch_id));
revoke all on public.shipments, public.shipment_lines from anon;
revoke insert, update, delete, truncate on public.shipments, public.shipment_lines from authenticated;
