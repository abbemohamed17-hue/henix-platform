-- 0065 Lab results and holds, complaints and recall, certificate of analysis.
--
-- C2 Lab results
-- * Quality limits on products and on raw materials (shared catalogues, like their names): max
--   moisture %, max aflatoxin ppb, min protein %. Null = no limit. Owner only (set_quality_limits).
-- * lab_results: one row per test, either of a finished lot or of a raw material delivery. Append
--   only: a wrong result is corrected by entering a new test; the newest counts.
-- * record_lab_result() compares the values with the limits. Outside a limit puts the lot (or the
--   delivery in the raw store) on hold: a qc_holds row. Owner or storekeeper releases it with a
--   reason, or rejects it (decide_hold). Every change is audited.
-- * An on-hold or rejected lot is never proposed and never accepted for a dispatch or counter sale:
--   a trigger on dispatch_lines refuses it; _dispatch (oldest lot first) and propose_lots skip it;
--   stock_available no longer counts its bags as available (new column held_bags).
--   CHANGED existing objects: _dispatch, propose_lots (same signatures, held lots skipped) and the
--   view stock_available (available_bags minus held bags, held_bags appended).
-- * Raw deliveries outside a limit are flagged on hold in the raw store (flag only; post_batch is
--   not changed).
--
-- C3 Complaints and recall
-- * complaints: customer, product, optionally a lot that this customer received, type, note,
--   status open -> investigating -> closed. Staff register them (create_complaint); a customer
--   may register one from their private page (public_customer_complaint, service role, rate
--   limited per customer as well as per IP by the app).
-- * lot_recall(): every customer who received a lot, bags each and phone.
--
-- C4 Certificate of analysis
-- * lot_certificate() for staff and public_lot_certificate() for a customer page, only for a lot
--   that customer received. Values vs limits and pass. The PDF is drawn by the app.

-- ===== limits =====================================================================================
alter table public.products
  add column if not exists qc_max_moisture_pct numeric(5,2) check (qc_max_moisture_pct between 0 and 100),
  add column if not exists qc_max_aflatoxin_ppb numeric(7,1) check (qc_max_aflatoxin_ppb between 0 and 10000),
  add column if not exists qc_min_protein_pct numeric(5,2) check (qc_min_protein_pct between 0 and 100);
alter table public.materials
  add column if not exists qc_max_moisture_pct numeric(5,2) check (qc_max_moisture_pct between 0 and 100),
  add column if not exists qc_max_aflatoxin_ppb numeric(7,1) check (qc_max_aflatoxin_ppb between 0 and 10000),
  add column if not exists qc_min_protein_pct numeric(5,2) check (qc_min_protein_pct between 0 and 100);

-- materials had no audit trigger; limits are a quality decision, so record who changed them
drop trigger if exists audit on public.materials;
create trigger audit after insert or update or delete on public.materials
  for each row execute function public.audit_row();

create or replace function public.set_quality_limits(p_kind text, p_id uuid, p_max_moisture numeric,
  p_max_aflatoxin numeric, p_min_protein numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.auth_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_max_moisture is not null and (p_max_moisture < 0 or p_max_moisture > 100)
     or p_min_protein is not null and (p_min_protein < 0 or p_min_protein > 100)
     or p_max_aflatoxin is not null and (p_max_aflatoxin < 0 or p_max_aflatoxin > 10000) then
    raise exception 'a limit is out of range' using errcode = 'P0001';
  end if;
  if p_kind = 'product' then
    update public.products set qc_max_moisture_pct = p_max_moisture, qc_max_aflatoxin_ppb = p_max_aflatoxin,
           qc_min_protein_pct = p_min_protein where id = p_id;
  elsif p_kind = 'material' then
    update public.materials set qc_max_moisture_pct = p_max_moisture, qc_max_aflatoxin_ppb = p_max_aflatoxin,
           qc_min_protein_pct = p_min_protein where id = p_id;
  else
    raise exception 'unknown kind' using errcode = 'P0001';
  end if;
  if not found then raise exception 'not found' using errcode = 'P0001'; end if;
end $$;
revoke execute on function public.set_quality_limits(text, uuid, numeric, numeric, numeric) from public, anon;
grant execute on function public.set_quality_limits(text, uuid, numeric, numeric, numeric) to authenticated;

-- What is outside the limits, in plain words. Empty array = pass. A missing value is not judged.
create or replace function public.lab_failures(p_moisture numeric, p_aflatoxin numeric, p_protein numeric,
  p_max_moisture numeric, p_max_aflatoxin numeric, p_min_protein numeric) returns text[]
language sql immutable set search_path = public as $$
  select array_remove(array[
    case when p_max_moisture is not null and p_moisture is not null and p_moisture > p_max_moisture
         then format('moisture %s%% is above the limit %s%%', p_moisture, p_max_moisture) end,
    case when p_max_aflatoxin is not null and p_aflatoxin is not null and p_aflatoxin > p_max_aflatoxin
         then format('aflatoxin %s ppb is above the limit %s ppb', p_aflatoxin, p_max_aflatoxin) end,
    case when p_min_protein is not null and p_protein is not null and p_protein < p_min_protein
         then format('protein %s%% is below the minimum %s%%', p_protein, p_min_protein) end
  ]::text[], null)
$$;
revoke execute on function public.lab_failures(numeric, numeric, numeric, numeric, numeric, numeric) from public, anon;
grant execute on function public.lab_failures(numeric, numeric, numeric, numeric, numeric, numeric) to authenticated;

-- ===== lab results and holds ======================================================================
create table public.lab_results (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  lot_id uuid references public.finished_lots(id),
  delivery_id uuid references public.deliveries(id),
  tested_on date not null default current_date,
  lab text check (lab is null or length(lab) <= 120),
  protein_pct numeric(5,2) check (protein_pct between 0 and 100),
  moisture_pct numeric(5,2) check (moisture_pct between 0 and 100),
  aflatoxin_ppb numeric(7,1) check (aflatoxin_ppb between 0 and 10000),
  fat_pct numeric(5,2) check (fat_pct between 0 and 100),
  fibre_pct numeric(5,2) check (fibre_pct between 0 and 100),
  ash_pct numeric(5,2) check (ash_pct between 0 and 100),
  passed boolean not null,
  failures text[] not null default '{}',
  note text check (note is null or length(note) <= 500),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (num_nonnulls(lot_id, delivery_id) = 1),
  check (num_nonnulls(protein_pct, moisture_pct, aflatoxin_ppb, fat_pct, fibre_pct, ash_pct) > 0)
);
create index lab_results_lot on public.lab_results (lot_id, created_at desc) where lot_id is not null;
create index lab_results_delivery on public.lab_results (delivery_id, created_at desc) where delivery_id is not null;
create index lab_results_branch on public.lab_results (branch_id, created_at desc);

create table public.qc_holds (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  lot_id uuid references public.finished_lots(id),
  delivery_id uuid references public.deliveries(id),
  lab_result_id uuid references public.lab_results(id),
  reason text not null check (length(reason) between 1 and 500),
  status text not null default 'on_hold' check (status in ('on_hold', 'released', 'rejected')),
  decision_note text check (decision_note is null or length(decision_note) <= 500),
  decided_by uuid,
  decided_at timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (num_nonnulls(lot_id, delivery_id) = 1),
  check (status = 'on_hold' or (decision_note is not null and decided_at is not null))
);
-- one open hold per lot / delivery
create unique index qc_holds_one_open_lot on public.qc_holds (lot_id) where status = 'on_hold' and lot_id is not null;
create unique index qc_holds_one_open_delivery on public.qc_holds (delivery_id) where status = 'on_hold' and delivery_id is not null;
create index qc_holds_branch on public.qc_holds (branch_id, status);

alter table public.lab_results enable row level security;
alter table public.qc_holds enable row level security;
revoke all on public.lab_results, public.qc_holds from anon;
revoke insert, update, delete, truncate on public.lab_results, public.qc_holds from authenticated;
grant select on public.lab_results, public.qc_holds to authenticated;

-- mill and sales staff of the branch read; an accountant with the mill or stock tick reads
create policy lab_results_read on public.lab_results for select to authenticated using (
  ((select public.auth_all_branches()) or (branch_id = (select public.auth_branch()) and (select public.auth_is_active())))
  and ((select public.auth_role()) = any (array['owner'::app_role, 'storekeeper'::app_role, 'sales_clerk'::app_role,
                                                'gate_clerk'::app_role, 'production_operator'::app_role])
       or ((select public.auth_role()) = 'accountant'::app_role
           and ((select public.auth_has_permission('stock'::app_permission)) or (select public.auth_has_permission('mill'::app_permission))))));
create policy qc_holds_read on public.qc_holds for select to authenticated using (
  ((select public.auth_all_branches()) or (branch_id = (select public.auth_branch()) and (select public.auth_is_active())))
  and ((select public.auth_role()) = any (array['owner'::app_role, 'storekeeper'::app_role, 'sales_clerk'::app_role,
                                                'gate_clerk'::app_role, 'production_operator'::app_role])
       or ((select public.auth_role()) = 'accountant'::app_role
           and ((select public.auth_has_permission('stock'::app_permission)) or (select public.auth_has_permission('mill'::app_permission))))));

create trigger audit after insert or update or delete on public.lab_results
  for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.qc_holds
  for each row execute function public.audit_row();

-- lab results never change; a hold only moves on_hold -> released / rejected, once
create or replace function public._lab_results_frozen() returns trigger
language plpgsql set search_path = public as $$
begin
  raise exception 'lab results are append-only: enter a new test instead' using errcode = 'P0001';
end $$;
create trigger lab_results_frozen before update or delete on public.lab_results
  for each row execute function public._lab_results_frozen();

create or replace function public._qc_hold_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'a hold is never deleted' using errcode = 'P0001'; end if;
  if old.status <> 'on_hold' then raise exception 'this hold is already decided' using errcode = 'P0001'; end if;
  if new.lot_id is distinct from old.lot_id or new.delivery_id is distinct from old.delivery_id
     or new.branch_id <> old.branch_id or new.reason <> old.reason or new.created_at <> old.created_at then
    raise exception 'only the decision of a hold can change' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger qc_hold_guard before update or delete on public.qc_holds
  for each row execute function public._qc_hold_guard();
revoke execute on function public._lab_results_frozen(), public._qc_hold_guard() from public, anon, authenticated;

-- A lot that may not be sold: an open hold or a rejection.
create or replace function public._lot_blocked(p_lot uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.qc_holds h where h.lot_id = p_lot and h.status in ('on_hold', 'rejected'))
$$;
revoke execute on function public._lot_blocked(uuid) from public, anon, authenticated;

-- Blocked lots of a branch, for the stock views (empty for a caller outside that branch).
create or replace function public.blocked_lots(p_branch uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct h.lot_id from public.qc_holds h
   where h.branch_id = p_branch and h.lot_id is not null and h.status in ('on_hold', 'rejected')
     and public.auth_in_branch(p_branch)
$$;
revoke execute on function public.blocked_lots(uuid) from public, anon;
grant execute on function public.blocked_lots(uuid) to authenticated;

-- The database refuses a held lot on any dispatch line (dispatch, counter sale, any future path).
create or replace function public._dispatch_line_not_held() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_no text;
begin
  if public._lot_blocked(new.lot_id) then
    select lot_no into v_no from public.finished_lots where id = new.lot_id;
    raise exception 'lot % is on hold after a lab test and cannot be sold', v_no using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke execute on function public._dispatch_line_not_held() from public, anon, authenticated;
create trigger dispatch_line_not_held before insert or update of lot_id on public.dispatch_lines
  for each row execute function public._dispatch_line_not_held();

-- internal: open a hold unless one is open or the lot / delivery is already rejected
create or replace function public._open_hold(p_branch uuid, p_lot uuid, p_delivery uuid, p_result uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  select id into v_id from public.qc_holds
   where (lot_id = p_lot or delivery_id = p_delivery) and status in ('on_hold', 'rejected')
   order by (status = 'on_hold') desc limit 1;
  if v_id is not null then return v_id; end if;
  insert into public.qc_holds (branch_id, lot_id, delivery_id, lab_result_id, reason)
  values (p_branch, p_lot, p_delivery, p_result, left(p_reason, 500))
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function public._open_hold(uuid, uuid, uuid, uuid, text) from public, anon, authenticated;

-- Enter a lab test of a finished lot (p_lot) or of a raw delivery (p_delivery).
create or replace function public.record_lab_result(p_lot uuid, p_delivery uuid, p_tested_on date, p_lab text,
  p_protein numeric, p_moisture numeric, p_aflatoxin numeric, p_fat numeric, p_fibre numeric, p_ash numeric,
  p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_branch uuid; v_lim record; v_fail text[]; v_id uuid; v_hold uuid; v_what text;
begin
  if num_nonnulls(p_lot, p_delivery) <> 1 then raise exception 'choose a lot or a delivery' using errcode = 'P0001'; end if;
  if num_nonnulls(p_protein, p_moisture, p_aflatoxin, p_fat, p_fibre, p_ash) = 0 then
    raise exception 'type at least one lab value' using errcode = 'P0001';
  end if;
  if p_tested_on is not null and p_tested_on > current_date + 1 then
    raise exception 'the test date is in the future' using errcode = 'P0001';
  end if;
  if p_lot is not null then
    -- lock the lot: a dispatch that is running finishes first, a later one sees the hold
    select l.branch_id, l.lot_no, p.qc_max_moisture_pct mm, p.qc_max_aflatoxin_ppb ma, p.qc_min_protein_pct mp
      into v_lim from public.finished_lots l join public.products p on p.id = l.product_id
     where l.id = p_lot for update of l;
    if v_lim.branch_id is null then raise exception 'lot not found' using errcode = 'P0001'; end if;
    perform public.require_role(array['owner','storekeeper','production_operator']::public.app_role[], v_lim.branch_id);
    v_what := 'lot ' || v_lim.lot_no;
  else
    select d.branch_id, d.number lot_no, m.qc_max_moisture_pct mm, m.qc_max_aflatoxin_ppb ma, m.qc_min_protein_pct mp
      into v_lim from public.deliveries d join public.materials m on m.id = d.material_id
     where d.id = p_delivery for update of d;
    if v_lim.branch_id is null then raise exception 'delivery not found' using errcode = 'P0001'; end if;
    perform public.require_role(array['owner','storekeeper','gate_clerk','production_operator']::public.app_role[], v_lim.branch_id);
    v_what := 'delivery ' || coalesce(v_lim.lot_no, '');
  end if;
  v_branch := v_lim.branch_id;
  v_fail := public.lab_failures(p_moisture, p_aflatoxin, p_protein, v_lim.mm, v_lim.ma, v_lim.mp);

  insert into public.lab_results (branch_id, lot_id, delivery_id, tested_on, lab, protein_pct, moisture_pct,
    aflatoxin_ppb, fat_pct, fibre_pct, ash_pct, passed, failures, note)
  values (v_branch, p_lot, p_delivery, coalesce(p_tested_on, current_date), nullif(trim(p_lab), ''), p_protein,
    p_moisture, p_aflatoxin, p_fat, p_fibre, p_ash, cardinality(v_fail) = 0, v_fail, nullif(trim(p_note), ''))
  returning id into v_id;

  if cardinality(v_fail) > 0 then
    v_hold := public._open_hold(v_branch, p_lot, p_delivery, v_id, 'Lab test of ' || v_what || ': ' || array_to_string(v_fail, '; '));
  end if;
  return jsonb_build_object('id', v_id, 'passed', cardinality(v_fail) = 0, 'failures', to_jsonb(v_fail), 'hold_id', v_hold);
end $$;
revoke execute on function public.record_lab_result(uuid, uuid, date, text, numeric, numeric, numeric, numeric, numeric, numeric, text) from public, anon;
grant execute on function public.record_lab_result(uuid, uuid, date, text, numeric, numeric, numeric, numeric, numeric, numeric, text) to authenticated;

-- Put a lot or delivery on hold by hand (a complaint, a smell, a torn bag): owner or storekeeper.
create or replace function public.place_hold(p_lot uuid, p_delivery uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_branch uuid;
begin
  if num_nonnulls(p_lot, p_delivery) <> 1 then raise exception 'choose a lot or a delivery' using errcode = 'P0001'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'write why it is put on hold' using errcode = 'P0001'; end if;
  if p_lot is not null then
    select branch_id into v_branch from public.finished_lots where id = p_lot for update;
  else
    select branch_id into v_branch from public.deliveries where id = p_delivery for update;
  end if;
  if v_branch is null then raise exception 'not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','storekeeper']::public.app_role[], v_branch);
  return public._open_hold(v_branch, p_lot, p_delivery, null, trim(p_reason));
end $$;
revoke execute on function public.place_hold(uuid, uuid, text) from public, anon;
grant execute on function public.place_hold(uuid, uuid, text) to authenticated;

-- Release (may be sold again) or reject (never sold) a hold, with a reason. Audited by trigger.
create or replace function public.decide_hold(p_hold uuid, p_decision text, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v public.qc_holds;
begin
  select * into v from public.qc_holds where id = p_hold for update;
  if v.id is null then raise exception 'hold not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','storekeeper']::public.app_role[], v.branch_id);
  if p_decision not in ('release', 'reject') then raise exception 'release or reject' using errcode = 'P0001'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'write the reason for the decision' using errcode = 'P0001'; end if;
  if v.status <> 'on_hold' then raise exception 'this hold is already decided' using errcode = 'P0001'; end if;
  update public.qc_holds set status = case when p_decision = 'release' then 'released' else 'rejected' end,
         decision_note = left(trim(p_reason), 500), decided_by = auth.uid(), decided_at = now()
   where id = p_hold;
end $$;
revoke execute on function public.decide_hold(uuid, text, text) from public, anon;
grant execute on function public.decide_hold(uuid, text, text) to authenticated;

-- ===== stock that may be sold =====================================================================
-- available_bags now leaves out bags in held or rejected lots; held_bags shows them.
create or replace view public.stock_available with (security_invoker = true) as
 select s.branch_id, s.product_id, s.name, s.name_so, s.bag_size_kg, s.bags, s.reorder_level_bags, s.is_low,
        least(coalesce(r.reserved, 0::bigint), 2147483647)::integer as reserved_bags,
        least(greatest(s.bags::bigint - coalesce(r.reserved, 0::bigint) - coalesce(h.held, 0::bigint), -2147483648), 2147483647)::integer as available_bags,
        least(greatest(coalesce(h.held, 0::bigint), -2147483648), 2147483647)::integer as held_bags
   from public.stock_by_product s
   left join lateral (select sum(ol.bags)::bigint as reserved
                        from public.order_lines ol join public.orders o on o.id = ol.order_id
                       where o.branch_id = s.branch_id and ol.product_id = s.product_id
                         and o.status = 'confirmed'::order_status
                         and not exists (select 1 from public.dispatches d where d.order_id = o.id)) r on true
   left join lateral (select sum(m.qty_bags)::bigint as held
                        from public.stock_moves m
                       where m.branch_id = s.branch_id and m.product_id = s.product_id
                         and m.lot_id in (select public.blocked_lots(s.branch_id))) h on true;

-- Core dispatch (from 0003), unchanged except: the oldest-lot-first pick skips held lots.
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
          and not public._lot_blocked(s.lot_id)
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

-- Proposed lots for a dispatch (oldest first), held lots left out (from 0003).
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
        and not public._lot_blocked(s.lot_id)
      order by s.received_on, s.lot_no loop
      order_line_id := v_ol.id; product_id := v_ol.product_id; lot_id := v_lot.lot_id;
      lot_no := v_lot.lot_no; received_on := v_lot.received_on; lot_bags := v_lot.bags;
      take_bags := least(v_left, v_lot.bags);
      v_left := v_left - take_bags;
      return next;
    end loop;
  end loop;
end $$;

-- ===== complaints =================================================================================
create table public.complaints (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  customer_id uuid not null references public.customers(id),
  product_id uuid not null references public.products(id),
  lot_id uuid references public.finished_lots(id),
  kind text not null check (kind in ('quality', 'short_weight', 'wrong_product', 'damaged_bag', 'other')),
  note text not null check (length(note) between 1 and 1000),
  status text not null default 'open' check (status in ('open', 'investigating', 'closed')),
  source text not null default 'staff' check (source in ('staff', 'customer')),
  resolution text check (resolution is null or length(resolution) <= 1000),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz
);
create index complaints_branch on public.complaints (branch_id, status, created_at desc);
create index complaints_lot on public.complaints (lot_id) where lot_id is not null;
create index complaints_customer on public.complaints (customer_id);

alter table public.complaints enable row level security;
revoke all on public.complaints from anon;
revoke insert, update, delete, truncate on public.complaints from authenticated;
grant select on public.complaints to authenticated;
create policy complaints_read on public.complaints for select to authenticated using (
  ((select public.auth_all_branches()) or (branch_id = (select public.auth_branch()) and (select public.auth_is_active())))
  and (select public.auth_role()) = any (array['owner'::app_role, 'storekeeper'::app_role, 'sales_clerk'::app_role]));
create trigger audit after insert or update or delete on public.complaints
  for each row execute function public.audit_row();

-- Did this customer receive bags of this lot?
create or replace function public._customer_got_lot(p_customer uuid, p_lot uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.dispatch_lines dl
                   join public.dispatches d on d.id = dl.dispatch_id
                   join public.orders o on o.id = d.order_id
                  where dl.lot_id = p_lot and o.customer_id = p_customer)
$$;
revoke execute on function public._customer_got_lot(uuid, uuid) from public, anon, authenticated;

create or replace function public._add_complaint(p_customer public.customers, p_product uuid, p_lot uuid,
  p_kind text, p_note text, p_source text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_product uuid := p_product; v_id uuid;
begin
  if p_kind is null or p_kind not in ('quality', 'short_weight', 'wrong_product', 'damaged_bag', 'other') then
    raise exception 'choose the kind of complaint' using errcode = 'P0001';
  end if;
  if length(trim(coalesce(p_note, ''))) < 3 then raise exception 'write what is wrong' using errcode = 'P0001'; end if;
  if length(p_note) > 1000 then raise exception 'the note is too long' using errcode = 'P0001'; end if;
  if p_lot is not null then
    if not public._customer_got_lot(p_customer.id, p_lot) then
      raise exception 'this customer did not receive that lot' using errcode = 'P0001';
    end if;
    select product_id into v_product from public.finished_lots where id = p_lot;
  end if;
  if v_product is null or not exists (select 1 from public.products where id = v_product) then
    raise exception 'choose the product' using errcode = 'P0001';
  end if;
  insert into public.complaints (branch_id, customer_id, product_id, lot_id, kind, note, source)
  values (p_customer.branch_id, p_customer.id, v_product, p_lot, p_kind, trim(p_note), p_source)
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function public._add_complaint(public.customers, uuid, uuid, text, text, text) from public, anon, authenticated;

create or replace function public.create_complaint(p_customer uuid, p_product uuid, p_lot uuid, p_kind text, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v public.customers;
begin
  select * into v from public.customers where id = p_customer;
  if v.id is null then raise exception 'customer not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','sales_clerk','storekeeper']::public.app_role[], v.branch_id);
  return public._add_complaint(v, p_product, p_lot, p_kind, p_note, 'staff');
end $$;
revoke execute on function public.create_complaint(uuid, uuid, uuid, text, text) from public, anon;
grant execute on function public.create_complaint(uuid, uuid, uuid, text, text) to authenticated;

create or replace function public.set_complaint_status(p_complaint uuid, p_status text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare v public.complaints;
begin
  select * into v from public.complaints where id = p_complaint for update;
  if v.id is null then raise exception 'complaint not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','sales_clerk','storekeeper']::public.app_role[], v.branch_id);
  if p_status not in ('open', 'investigating', 'closed') then raise exception 'unknown status' using errcode = 'P0001'; end if;
  if p_status = 'closed' and length(trim(coalesce(p_note, ''))) < 3 then
    raise exception 'write how the complaint was solved' using errcode = 'P0001';
  end if;
  update public.complaints set status = p_status, updated_at = now(),
         resolution = coalesce(nullif(left(trim(coalesce(p_note, '')), 1000), ''), resolution),
         closed_at = case when p_status = 'closed' then now() else null end
   where id = p_complaint;
end $$;
revoke execute on function public.set_complaint_status(uuid, text, text) from public, anon;
grant execute on function public.set_complaint_status(uuid, text, text) to authenticated;

-- ===== recall =====================================================================================
-- Every customer who received bags of the lot. Owner, storekeeper and sales clerk of its branch.
create or replace function public.lot_recall(p_lot uuid)
returns table (customer_id uuid, name text, phone text, location text, bags int, first_at timestamptz,
               last_at timestamptz, dispatches text)
language plpgsql stable security definer set search_path = public as $$
declare v_branch uuid;
begin
  select branch_id into v_branch from public.finished_lots where id = p_lot;
  if v_branch is null then raise exception 'lot not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','storekeeper','sales_clerk']::public.app_role[], v_branch);
  return query
  select c.id, c.name, c.phone, c.location, sum(dl.bags)::int, min(d.dispatched_at), max(d.dispatched_at),
         string_agg(distinct d.number, ', ')
    from public.dispatch_lines dl
    join public.dispatches d on d.id = dl.dispatch_id
    join public.orders o on o.id = d.order_id
    join public.customers c on c.id = o.customer_id
   where dl.lot_id = p_lot
   group by c.id, c.name, c.phone, c.location
   order by max(d.dispatched_at) desc;
end $$;
revoke execute on function public.lot_recall(uuid) from public, anon;
grant execute on function public.lot_recall(uuid) to authenticated;

-- ===== certificate of analysis ====================================================================
-- Newest lab result of the lot; a lot received in a sales branch with no test of its own uses the
-- test of the mill lot it came from (its batch number).
create or replace function public._lot_certificate(p_lot uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_lot public.finished_lots; v_p public.products; v_r public.lab_results; v_src text := 'lot';
  v_made date; v_fail text[]; v_state text;
begin
  select * into v_lot from public.finished_lots where id = p_lot;
  if v_lot.id is null then return null; end if;
  select * into v_p from public.products where id = v_lot.product_id;
  select * into v_r from public.lab_results where lot_id = p_lot order by tested_on desc, created_at desc limit 1;
  if v_r.id is null and v_lot.batch_no is not null then
    select r.* into v_r from public.lab_results r join public.finished_lots m on m.id = r.lot_id
     where m.lot_no = v_lot.batch_no and m.id <> v_lot.id and m.product_id = v_lot.product_id
     order by r.tested_on desc, r.created_at desc limit 1;
    if v_r.id is not null then v_src := 'batch'; end if;
  end if;
  select b.produced_on into v_made from public.batches b
   where b.id = v_lot.batch_id or (v_lot.batch_id is null and b.number = v_lot.batch_no) limit 1;
  v_fail := case when v_r.id is null then null else
    public.lab_failures(v_r.moisture_pct, v_r.aflatoxin_ppb, v_r.protein_pct,
                        v_p.qc_max_moisture_pct, v_p.qc_max_aflatoxin_ppb, v_p.qc_min_protein_pct) end;
  select h.status into v_state from public.qc_holds h where h.lot_id = p_lot
   order by (h.status = 'rejected') desc, (h.status = 'on_hold') desc, h.created_at desc limit 1;
  return jsonb_build_object(
    'lot_id', v_lot.id, 'lot_no', v_lot.lot_no, 'batch_no', v_lot.batch_no,
    'branch', (select name from public.branches where id = v_lot.branch_id),
    'product', v_p.name, 'bag_size_kg', v_p.bag_size_kg,
    'produced_on', coalesce(v_made, v_lot.received_on), 'received_on', v_lot.received_on,
    'result', case when v_r.id is null then null else jsonb_build_object(
       'tested_on', v_r.tested_on, 'lab', v_r.lab, 'source', v_src,
       'protein_pct', v_r.protein_pct, 'moisture_pct', v_r.moisture_pct, 'aflatoxin_ppb', v_r.aflatoxin_ppb,
       'fat_pct', v_r.fat_pct, 'fibre_pct', v_r.fibre_pct, 'ash_pct', v_r.ash_pct) end,
    'limits', jsonb_build_object('max_moisture_pct', v_p.qc_max_moisture_pct,
       'max_aflatoxin_ppb', v_p.qc_max_aflatoxin_ppb, 'min_protein_pct', v_p.qc_min_protein_pct),
    'failures', to_jsonb(v_fail),
    'hold', v_state,
    'pass', case when v_r.id is null then null
                 else cardinality(v_fail) = 0 and coalesce(v_state, 'released') = 'released' end);
end $$;
revoke execute on function public._lot_certificate(uuid) from public, anon, authenticated;

create or replace function public.lot_certificate(p_lot uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_branch uuid;
begin
  select branch_id into v_branch from public.finished_lots where id = p_lot;
  if v_branch is null then return null; end if;
  if not (public.auth_can(array['owner','storekeeper','sales_clerk','gate_clerk','production_operator']::public.app_role[], v_branch)
          or public.auth_accountant_can('stock', v_branch) or public.auth_accountant_can('mill', v_branch)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return public._lot_certificate(p_lot);
end $$;
revoke execute on function public.lot_certificate(uuid) from public, anon;
grant execute on function public.lot_certificate(uuid) to authenticated;

-- ===== the customer's private page ================================================================
-- The customer of a page token, or null. Untrusted pages (made by the customer on the web shop)
-- only see orders placed from the page, as in public_customer_page.
create or replace function public._page_customer(p_token text) returns public.customers
language plpgsql stable security definer set search_path = public as $$
declare v public.customers;
begin
  if p_token is null or length(p_token) < 40 then return null; end if;
  select c.* into v from public.customer_pages pg join public.customers c on c.id = pg.customer_id
    join public.branches b on b.id = c.branch_id and b.is_active
   where pg.token = p_token and c.is_active and pg.created_at > now() - interval '365 days';
  return v;
end $$;
revoke execute on function public._page_customer(text) from public, anon, authenticated;

-- lots of orders the page may show
create or replace function public._page_lots(p_token text)
returns table (lot_id uuid, lot_no text, product_id uuid, product text, bags int, last_at timestamptz)
language sql stable security definer set search_path = public as $$
  select dl.lot_id, l.lot_no, l.product_id, p.name, sum(dl.bags)::int, max(d.dispatched_at)
    from public.customer_pages pg
    join public.orders o on o.customer_id = pg.customer_id
    join public.dispatches d on d.order_id = o.id
    join public.dispatch_lines dl on dl.dispatch_id = d.id
    join public.finished_lots l on l.id = dl.lot_id
    join public.products p on p.id = l.product_id
   where pg.token = p_token and pg.customer_id = (public._page_customer(p_token)).id
     and (pg.trusted or exists (select 1 from public.order_links ol2 where ol2.order_id = o.id and ol2.from_customer_page))
   group by dl.lot_id, l.lot_no, l.product_id, p.name
$$;
revoke execute on function public._page_lots(text) from public, anon, authenticated;

create or replace function public.public_customer_lots(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if (public._page_customer(p_token)).id is null then return null; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('lot_id', x.lot_id, 'lot_no', x.lot_no, 'product', x.product,
                                                       'bags', x.bags, 'last_at', x.last_at) order by x.last_at desc)
                     from (select * from public._page_lots(p_token) order by last_at desc limit 50) x), '[]'::jsonb);
end $$;
revoke execute on function public.public_customer_lots(text) from public, anon, authenticated;
grant execute on function public.public_customer_lots(text) to service_role;

create or replace function public.public_lot_certificate(p_token text, p_lot uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public._page_lots(p_token) x where x.lot_id = p_lot) then return null; end if;
  return public._lot_certificate(p_lot) - 'lot_id';
end $$;
revoke execute on function public.public_lot_certificate(text, uuid) from public, anon, authenticated;
grant execute on function public.public_lot_certificate(text, uuid) to service_role;

-- A complaint from the customer's page: only about a lot they received. At most 5 a day per customer.
create or replace function public.public_customer_complaint(p_token text, p_lot uuid, p_kind text, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v public.customers;
begin
  v := public._page_customer(p_token);
  if v.id is null then raise exception 'link expired' using errcode = 'P0001'; end if;
  if p_lot is null or not exists (select 1 from public._page_lots(p_token) x where x.lot_id = p_lot) then
    raise exception 'choose a delivery you received' using errcode = 'P0001';
  end if;
  if not public.rate_limit_hit('complaint:' || v.id::text, 5, 86400) then
    raise exception 'too many complaints today; please message us on WhatsApp' using errcode = 'P0001';
  end if;
  return public._add_complaint(v, null, p_lot, p_kind, p_note, 'customer');
end $$;
revoke execute on function public.public_customer_complaint(text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.public_customer_complaint(text, uuid, text, text) to service_role;
