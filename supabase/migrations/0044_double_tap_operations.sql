-- Double tap protection for waste, fault reports and the logbook; one job per fault; text and number limits.
-- Same pattern as 0036: overloads that take a request key (p_request) and wrap the original function.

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
  if p_qty > 1000000 then raise exception 'quantity is too large (most 1,000,000)'; end if;
  if length(coalesce(p_note, '')) > 300 then raise exception 'comment is too long (most 300 letters)'; end if;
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

create or replace function public.report_issue(p_branch uuid, p_category text, p_machine uuid, p_asset text,
  p_description text, p_cause text default null, p_severity text default 'medium', p_stops boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.auth_in_branch(p_branch) or public.auth_role() = 'accountant' then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if coalesce(trim(p_description), '') = '' then raise exception 'describe what is broken'; end if;
  if length(p_description) > 500 or length(coalesce(p_cause, '')) > 500 or length(coalesce(p_asset, '')) > 200 then
    raise exception 'text is too long (description and cause most 500 letters, place most 200)';
  end if;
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

create or replace function public.add_log(p_branch uuid, p_category text, p_body text, p_shift text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.auth_in_branch(p_branch) or public.auth_role() = 'accountant' then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if coalesce(trim(p_body), '') = '' then raise exception 'write what happened'; end if;
  if length(p_body) > 2000 then raise exception 'entry is too long (most 2,000 letters)'; end if;
  insert into public.log_entries (branch_id, category, shift, body, staff_id)
  values (p_branch, coalesce(p_category, 'other'), p_shift, trim(p_body), public.auth_staff_id())
  returning id into v_id;
  return v_id;
end $$;

-- assign_fault: the fault row is already locked FOR UPDATE; only an open fault can be given out, so a double
-- tap on "Assign" cannot make a second work order.
create or replace function public.assign_fault(p_fault uuid, p_assigned uuid, p_due date default null, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare f public.fault_reports; v_id uuid;
begin
  select * into f from public.fault_reports where id = p_fault for update;
  if f.id is null or not public.auth_maint(f.branch_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if f.status = 'closed' then raise exception 'fault is already closed'; end if;
  if f.status <> 'open' then raise exception 'this fault already has a job'; end if;
  if p_assigned is not null and not exists (select 1 from public.staff where id = p_assigned and branch_id = f.branch_id) then
    raise exception 'assign someone from this branch';
  end if;
  insert into public.work_orders (branch_id, machine_id, fault_id, kind, description, assigned_to, due_on)
  values (f.branch_id, f.machine_id, f.id, 'repair', coalesce(nullif(trim(coalesce(p_note, '')), ''), f.description), p_assigned, p_due)
  returning id into v_id;
  update public.fault_reports set status = 'in_work' where id = f.id;
  return v_id;
end $$;

create or replace function public.record_waste(p_branch uuid, p_item_type text, p_item uuid, p_qty int,
  p_cause text, p_grade text, p_staff_no text, p_note text, p_request uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v jsonb; v_id uuid;
begin
  if p_request is not null then
    v := public._claim_request(p_request, 'waste');
    if v is not null then return (v ->> 'id')::uuid; end if;
  end if;
  v_id := public.record_waste(p_branch, p_item_type, p_item, p_qty, p_cause, p_grade, p_staff_no, p_note);
  if p_request is not null then perform public._finish_request(p_request, jsonb_build_object('id', v_id)); end if;
  return v_id;
end $$;

create or replace function public.report_issue(p_branch uuid, p_category text, p_machine uuid, p_asset text,
  p_description text, p_cause text, p_severity text, p_stops boolean, p_request uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v jsonb; v_id uuid;
begin
  if p_request is not null then
    v := public._claim_request(p_request, 'fault');
    if v is not null then return (v ->> 'id')::uuid; end if;
  end if;
  v_id := public.report_issue(p_branch, p_category, p_machine, p_asset, p_description, p_cause, p_severity, p_stops);
  if p_request is not null then perform public._finish_request(p_request, jsonb_build_object('id', v_id)); end if;
  return v_id;
end $$;

create or replace function public.add_log(p_branch uuid, p_category text, p_body text, p_shift text, p_request uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v jsonb; v_id uuid;
begin
  if p_request is not null then
    v := public._claim_request(p_request, 'log');
    if v is not null then return (v ->> 'id')::uuid; end if;
  end if;
  v_id := public.add_log(p_branch, p_category, p_body, p_shift);
  if p_request is not null then perform public._finish_request(p_request, jsonb_build_object('id', v_id)); end if;
  return v_id;
end $$;

revoke execute on function
  public.record_waste(uuid, text, uuid, int, text, text, text, text, uuid),
  public.report_issue(uuid, text, uuid, text, text, text, text, boolean, uuid),
  public.add_log(uuid, text, text, text, uuid)
  from public, anon;
grant execute on function
  public.record_waste(uuid, text, uuid, int, text, text, text, text, uuid),
  public.report_issue(uuid, text, uuid, text, text, text, text, boolean, uuid),
  public.add_log(uuid, text, text, text, uuid)
  to authenticated;

-- One open job per fault. Production may already hold duplicates from double taps; then skip, do not fail.
do $$
begin
  if exists (select 1 from public.work_orders where fault_id is not null and status = 'open'
             group by fault_id having count(*) > 1) then
    raise notice 'work_orders_one_open_per_fault not created: some faults already have two open jobs; close the extra ones and re-run';
  else
    create unique index if not exists work_orders_one_open_per_fault on public.work_orders (fault_id)
      where fault_id is not null and status = 'open';
  end if;
end $$;
