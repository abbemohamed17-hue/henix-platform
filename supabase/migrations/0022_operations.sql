-- Operations: fault reports for anything (not only machines), the mechanic's jobs,
-- waste/loss with a quality class, who handled stock (staff number) and the daily logbook.

alter table public.doc_numbers drop constraint doc_numbers_doc_type_check;
alter table public.doc_numbers add constraint doc_numbers_doc_type_check check (doc_type in
  ('EMP', 'RCV', 'ORD', 'DN', 'INV', 'PAY', 'CNT', 'GRN', 'SPY', 'BAT', 'LS', 'SLP', 'FLT', 'WO', 'WST'));

-- ---------------------------------------------------------------- faults for anything
alter table public.fault_reports alter column machine_id drop not null;
alter table public.fault_reports add column category text not null default 'machine'
  check (category in ('machine', 'vehicle', 'building', 'electrical', 'material', 'other'));
alter table public.fault_reports add column asset text;   -- e.g. truck KDA 123X, roof of store 2
alter table public.fault_reports add column cause text;   -- what caused it, in the reporter's words
alter table public.fault_reports add constraint fault_has_target check (machine_id is not null or asset is not null);
alter table public.work_orders alter column machine_id drop not null;
alter table public.work_orders add constraint work_has_target check (machine_id is not null or fault_id is not null);

-- branch comes from the machine; without a machine, from the fault (work order) or as given
create or replace function public.maint_branch_of_machine() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.machine_id is not null then
    select branch_id into new.branch_id from public.machines where id = new.machine_id;
    if new.branch_id is null then raise exception 'machine not found'; end if;
  elsif tg_table_name = 'work_orders' then
    if new.fault_id is not null then
      select branch_id into new.branch_id from public.fault_reports where id = new.fault_id;
    end if;
  end if;
  if new.branch_id is null then raise exception 'branch is missing'; end if;
  return new;
end $$;

-- mechanics plan and close work like the storekeeper and the production operator
create or replace function public.auth_maint(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.auth_can(array['owner', 'storekeeper', 'production_operator', 'mechanic']::public.app_role[], b)
$$;

-- Report a fault on a machine, a vehicle, the building, power, spilled material or anything else.
create or replace function public.report_issue(p_branch uuid, p_category text, p_machine uuid, p_asset text,
  p_description text, p_cause text default null, p_severity text default 'medium', p_stops boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.auth_in_branch(p_branch) or public.auth_role() = 'accountant' then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if coalesce(trim(p_description), '') = '' then raise exception 'describe what is broken'; end if;
  if p_machine is not null and not exists (select 1 from public.machines where id = p_machine and branch_id = p_branch) then
    raise exception 'machine not found in this branch';
  end if;
  if p_machine is null and coalesce(trim(p_asset), '') = '' then raise exception 'say what is broken (machine, vehicle, place)'; end if;
  insert into public.fault_reports (branch_id, machine_id, category, asset, description, cause, severity, stops_machine)
  values (p_branch, p_machine, coalesce(p_category, 'other'), nullif(trim(coalesce(p_asset, '')), ''), trim(p_description),
          nullif(trim(coalesce(p_cause, '')), ''), coalesce(p_severity, 'medium'), coalesce(p_stops, false) and p_machine is not null)
  returning id into v_id;
  if p_stops and p_machine is not null then
    insert into public.downtime (machine_id, fault_id, reason) values (p_machine, v_id, left(trim(p_description), 200))
    on conflict do nothing;
  end if;
  return v_id;
end $$;

-- Give a fault to a mechanic / electrician: makes the work order.
create or replace function public.assign_fault(p_fault uuid, p_assigned uuid, p_due date default null, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare f public.fault_reports; v_id uuid;
begin
  select * into f from public.fault_reports where id = p_fault for update;
  if f.id is null or not public.auth_maint(f.branch_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if f.status = 'closed' then raise exception 'fault is already closed'; end if;
  if p_assigned is not null and not exists (select 1 from public.staff where id = p_assigned and branch_id = f.branch_id) then
    raise exception 'assign someone from this branch';
  end if;
  insert into public.work_orders (branch_id, machine_id, fault_id, kind, description, assigned_to, due_on)
  values (f.branch_id, f.machine_id, f.id, 'repair', coalesce(nullif(trim(coalesce(p_note, '')), ''), f.description), p_assigned, p_due)
  returning id into v_id;
  update public.fault_reports set status = 'in_work' where id = f.id;
  return v_id;
end $$;

create or replace function public.close_work_order(p_order uuid, p_hours numeric default null,
  p_parts bigint default null, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v public.work_orders; m public.machines;
begin
  select * into v from public.work_orders where id = p_order for update;
  if v.id is null or not public.auth_maint(v.branch_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if v.status <> 'open' then raise exception 'work order is already closed'; end if;
  update public.work_orders set status = 'done', done_at = now(), labour_hours = p_hours, parts_cost_minor = p_parts,
    currency = (select currency from public.branches where id = v.branch_id),
    result_note = nullif(trim(coalesce(p_note, '')), '')
   where id = p_order;
  if v.fault_id is not null then
    update public.fault_reports set status = 'closed', closed_at = now() where id = v.fault_id;
  end if;
  if v.machine_id is not null then
    update public.downtime set ended_at = now(), work_order_id = coalesce(work_order_id, p_order)
     where machine_id = v.machine_id and ended_at is null;
    if v.kind = 'service' then
      select * into m from public.machines where id = v.machine_id;
      update public.machines set last_service_on = current_date,
        next_service_on = case when m.service_every_days is not null then current_date + m.service_every_days end
       where id = v.machine_id;
    end if;
  end if;
  return p_order;
end $$;

-- ---------------------------------------------------------------- staff number lookup
create or replace function public.staff_by_no(p_branch uuid, p_staff_no text) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v uuid;
begin
  select id into v from public.staff
   where branch_id = p_branch and is_active and upper(staff_no) = upper(trim(coalesce(p_staff_no, '')));
  if v is null then raise exception 'staff number not found in this branch'; end if;
  return v;
end $$;

-- ---------------------------------------------------------------- who handled stock
-- One row per stock document: the staff number of the person who loaded, took or produced.
create table public.stock_handlers (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  ref_table text not null check (ref_table in ('dispatches', 'batches', 'shipments', 'receipts', 'stock_counts')),
  ref_id uuid not null,
  staff_id uuid not null references public.staff(id),
  recorded_by uuid default auth.uid(),
  recorded_at timestamptz not null default now(),
  unique (ref_table, ref_id)
);
create trigger append_only before update or delete on public.stock_handlers
  for each row execute function public.forbid_change();

create or replace function public.set_handler(p_ref_table text, p_ref_id uuid, p_staff_no text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_branch uuid; v_staff uuid; v_id uuid;
begin
  if p_ref_table not in ('dispatches', 'batches', 'shipments', 'receipts', 'stock_counts') then raise exception 'unknown document'; end if;
  execute format('select branch_id from public.%I where id = $1', p_ref_table) into v_branch using p_ref_id;
  if v_branch is null or not public.auth_in_branch(v_branch) or public.auth_role() = 'accountant' then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  v_staff := public.staff_by_no(v_branch, p_staff_no);
  insert into public.stock_handlers (branch_id, ref_table, ref_id, staff_id) values (v_branch, p_ref_table, p_ref_id, v_staff)
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------- waste and loss
create table public.waste_records (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  number text unique,
  item_type text not null check (item_type in ('finished', 'raw')),
  product_id uuid references public.products(id),
  material_id uuid references public.materials(id),
  qty_bags int check (qty_bags > 0),
  qty_kg int check (qty_kg > 0),
  cause text not null check (cause in ('spill', 'torn_bag', 'wet_mould', 'pests', 'expired', 'production', 'transport', 'other')),
  grade text not null check (grade in ('scrap', 'grade_b', 'rework', 'animal_reuse')),
  note text,
  loss_minor bigint not null default 0,
  currency text not null check (currency in ('USD', 'KES')),
  staff_id uuid not null references public.staff(id),
  recorded_by uuid default auth.uid(),
  recorded_at timestamptz not null default now(),
  check ((item_type = 'finished' and product_id is not null and qty_bags is not null and material_id is null and qty_kg is null)
      or (item_type = 'raw' and material_id is not null and qty_kg is not null and product_id is null and qty_bags is null))
);
create index on public.waste_records (branch_id, recorded_at desc);
create trigger set_number before insert on public.waste_records
  for each row execute function public.mill_set_number('WST');
create trigger append_only before update or delete on public.waste_records
  for each row execute function public.forbid_change();
create trigger audit after insert on public.waste_records
  for each row execute function public.audit_row();

-- Take waste out of stock, oldest lot / delivery first, with the value lost.
-- Pass 1 plans the lots and the loss value; pass 2 writes the record and the stock moves.
create or replace function public.record_waste(p_branch uuid, p_item_type text, p_item uuid, p_qty int,
  p_cause text, p_grade text, p_staff_no text, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid; v_staff uuid; v_cur text; v_left int; v_take int; v_loss bigint := 0; r record;
  v_plan jsonb := '[]'::jsonb; x jsonb;
begin
  if not public.auth_can(array['owner', 'storekeeper', 'production_operator']::public.app_role[], p_branch) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_qty is null or p_qty <= 0 then raise exception 'quantity must be more than 0'; end if;
  if p_item_type not in ('finished', 'raw') then raise exception 'choose bags of feed or raw material'; end if;
  v_staff := public.staff_by_no(p_branch, p_staff_no);
  select currency into v_cur from public.branches where id = p_branch;
  perform pg_advisory_xact_lock(hashtext('stock:' || p_branch::text));

  v_left := p_qty;
  -- plan oldest first (lots by received date, deliveries by received date)
  for r in
    select * from (
      select l.id, l.cost_per_bag_minor as price, sum(m.qty_bags)::int as bal, l.received_on as d
      from public.finished_lots l join public.stock_moves m on m.lot_id = l.id
      where p_item_type = 'finished' and l.branch_id = p_branch and l.product_id = p_item
      group by l.id, l.cost_per_bag_minor, l.received_on having sum(m.qty_bags) > 0
      union all
      select dl.id, coalesce(dl.price_per_kg_minor, 0), sum(m.qty_kg)::int, dl.received_on
      from public.deliveries dl join public.stock_moves m on m.delivery_id = dl.id
      where p_item_type = 'raw' and dl.branch_id = p_branch and m.material_id = p_item
      group by dl.id, dl.price_per_kg_minor, dl.received_on having sum(m.qty_kg) > 0
    ) q order by q.d, q.id loop
    exit when v_left = 0;
    v_take := least(v_left, r.bal);
    v_plan := v_plan || jsonb_build_object('id', r.id, 'take', v_take);
    v_loss := v_loss + v_take * r.price;
    v_left := v_left - v_take;
  end loop;
  if v_left > 0 then
    raise exception 'not enough in stock: only % left', p_qty - v_left;
  end if;

  insert into public.waste_records (branch_id, item_type, product_id, material_id, qty_bags, qty_kg, cause, grade, note,
                                    loss_minor, currency, staff_id)
  values (p_branch, p_item_type,
          case when p_item_type = 'finished' then p_item end, case when p_item_type = 'raw' then p_item end,
          case when p_item_type = 'finished' then p_qty end, case when p_item_type = 'raw' then p_qty end,
          p_cause, p_grade, nullif(trim(coalesce(p_note, '')), ''), v_loss, v_cur, v_staff)
  returning id into v_id;

  for x in select * from jsonb_array_elements(v_plan) loop
    if p_item_type = 'finished' then
      insert into public.stock_moves (branch_id, item_type, product_id, lot_id, qty_bags, reason, ref_table, ref_id)
      values (p_branch, 'finished', p_item, (x ->> 'id')::uuid, -(x ->> 'take')::int, 'damage', 'waste_records', v_id);
    else
      insert into public.stock_moves (branch_id, item_type, material_id, delivery_id, qty_kg, reason, ref_table, ref_id)
      values (p_branch, 'raw', p_item, (x ->> 'id')::uuid, -(x ->> 'take')::int, 'damage', 'waste_records', v_id);
    end if;
  end loop;
  return v_id;
end $$;

-- ---------------------------------------------------------------- logbook
create table public.log_entries (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  category text not null check (category in ('production', 'stock', 'sales', 'maintenance', 'safety', 'quality', 'people', 'other')),
  shift text check (shift in ('day', 'night')),
  body text not null check (length(trim(body)) > 0),
  staff_id uuid references public.staff(id),
  written_by uuid default auth.uid(),
  written_at timestamptz not null default now()
);
create index on public.log_entries (branch_id, written_at desc);
create trigger append_only before update or delete on public.log_entries
  for each row execute function public.forbid_change();

create or replace function public.add_log(p_branch uuid, p_category text, p_body text, p_shift text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.auth_in_branch(p_branch) or public.auth_role() = 'accountant' then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if coalesce(trim(p_body), '') = '' then raise exception 'write what happened'; end if;
  insert into public.log_entries (branch_id, category, shift, body, staff_id)
  values (p_branch, coalesce(p_category, 'other'), p_shift, trim(p_body), public.auth_staff_id())
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------- access
alter table public.stock_handlers enable row level security;
alter table public.waste_records enable row level security;
alter table public.log_entries enable row level security;
create policy stock_handlers_read on public.stock_handlers for select to authenticated using (public.auth_maint_read(branch_id));
create policy waste_read on public.waste_records for select to authenticated
  using (public.auth_maint_read(branch_id) or public.auth_accountant_can('stock', branch_id));
create policy log_read on public.log_entries for select to authenticated using (public.auth_maint_read(branch_id));
revoke all on public.stock_handlers, public.waste_records, public.log_entries from anon;
revoke insert, update, delete, truncate on public.stock_handlers, public.waste_records, public.log_entries from authenticated;

revoke execute on function public.report_issue(uuid, text, uuid, text, text, text, text, boolean),
  public.assign_fault(uuid, uuid, date, text), public.staff_by_no(uuid, text), public.set_handler(text, uuid, text),
  public.record_waste(uuid, text, uuid, int, text, text, text, text), public.add_log(uuid, text, text, text) from public, anon;
revoke execute on function public.staff_by_no(uuid, text) from authenticated;
grant execute on function public.report_issue(uuid, text, uuid, text, text, text, text, boolean),
  public.assign_fault(uuid, uuid, date, text), public.set_handler(text, uuid, text),
  public.record_waste(uuid, text, uuid, int, text, text, text, text), public.add_log(uuid, text, text, text) to authenticated;

-- Check a typed staff number before posting a stock document (members of the branch only).
create or replace function public.staff_no_ok(p_branch uuid, p_staff_no text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.auth_in_branch(p_branch) and exists (
    select 1 from public.staff where branch_id = p_branch and is_active and upper(staff_no) = upper(trim(coalesce(p_staff_no, ''))))
$$;
revoke execute on function public.staff_no_ok(uuid, text) from public, anon;
grant execute on function public.staff_no_ok(uuid, text) to authenticated;
