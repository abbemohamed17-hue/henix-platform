-- E1: delivery routes (trips) and driver proof of delivery.
--
-- A trip is a delivery run (delivery_runs, DR- number) for one day: date, vehicle (a fleet
-- vehicle or free text), driver (staff number, or name + phone), area and the dispatched orders
-- it drops (delivery_stops, in driving order).
--
-- Drivers get no login and no new role. Staff share a private trip link on WhatsApp
-- (delivery_trip_links: long random token, valid 3 days, can be stopped). The link shows only
-- that trip's stops: customer name, phone, area/address and bags per product. Never prices,
-- balances or stock. Per stop the driver marks "Delivered" (receiver name, optional photo) or
-- "Not delivered" (reason). The result flows back to the order (delivered_at, status) and is
-- audited like every other stop change.
--
-- Changes to existing objects:
--  * customers gains `area` (delivery area, free text).
--  * delivery_runs: vehicle_id may be empty when vehicle_text is written; new columns area,
--    driver_name, driver_phone, vehicle_text.
--  * delivery_stops: photo_path, closed_via. A failed stop no longer blocks the dispatch: it can
--    go on a later trip (the one-stop-per-dispatch rule now counts open and delivered stops only).
--  * close_delivery_stop (staff) now also marks the order delivered. Same signature.

-- 1 ---------------------------------------------------------------------------------------------
alter table public.customers
  add column if not exists area text check (area is null or length(area) <= 60);
create index if not exists customers_area on public.customers (branch_id, area);

alter table public.delivery_runs
  alter column vehicle_id drop not null,
  add column if not exists vehicle_text text check (vehicle_text is null or length(vehicle_text) between 2 and 40),
  add column if not exists driver_name text check (driver_name is null or length(driver_name) <= 80),
  add column if not exists driver_phone text check (driver_phone is null or length(driver_phone) <= 30),
  add column if not exists area text check (area is null or length(area) <= 60);
alter table public.delivery_runs drop constraint if exists delivery_runs_has_vehicle;
alter table public.delivery_runs add constraint delivery_runs_has_vehicle check (vehicle_id is not null or vehicle_text is not null);

alter table public.delivery_stops
  add column if not exists photo_path text
    check (photo_path is null or photo_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png)$'),
  add column if not exists closed_via text check (closed_via is null or closed_via in ('staff', 'link'));
alter table public.delivery_stops drop constraint if exists delivery_stops_dispatch_id_key;
create unique index if not exists delivery_stops_one_open on public.delivery_stops (dispatch_id) where status <> 'failed';
create index if not exists delivery_stops_dispatch on public.delivery_stops (dispatch_id);

-- a stop taken off a planned trip is deleted: keep that in the audit log too
drop trigger if exists audit_delete on public.delivery_stops;
create trigger audit_delete after delete on public.delivery_stops for each row execute function public.audit_row();

-- 2 ---------------------------------------------------------------------------------------------
create table public.delivery_trip_links (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  run_id uuid not null references public.delivery_runs(id),
  token text not null unique default encode(extensions.gen_random_bytes(32), 'hex') check (length(token) >= 40),
  expires_at timestamptz not null default now() + interval '3 days',
  revoked_at timestamptz,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.delivery_trip_links (run_id);
alter table public.delivery_trip_links enable row level security;
-- the planners of the branch see the link so they can send it; nobody writes it except the functions below
create policy delivery_trip_links_read on public.delivery_trip_links for select to authenticated using (public.auth_fleet(branch_id));
revoke insert, update, delete on public.delivery_trip_links from anon, authenticated;
create trigger audit after insert or update on public.delivery_trip_links for each row execute function public.audit_row();

do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('delivery-photos', 'delivery-photos', false, 5242880)
    on conflict (id) do nothing;
  end if;
end $$;

-- 3 ---------------------------------------------------------------------------------------------
-- Put dispatches on a trip (after the run row exists). Checked one by one, in the given order.
create or replace function public._trip_add_stops(p_run uuid, p_dispatches uuid[]) returns int
language plpgsql security definer set search_path = public as $$
declare v_run public.delivery_runs; d uuid; i int; n int := 0; v_o public.orders;
begin
  select * into v_run from public.delivery_runs where id = p_run;
  select coalesce(max(seq), 0) into i from public.delivery_stops where run_id = p_run;
  foreach d in array coalesce(p_dispatches, '{}'::uuid[]) loop
    if exists (select 1 from public.delivery_stops where run_id = p_run and dispatch_id = d) then continue; end if;
    select o.* into v_o from public.dispatches x join public.orders o on o.id = x.order_id
     where x.id = d and x.branch_id = v_run.branch_id;
    if v_o.id is null then raise exception 'delivery note not found in this branch' using errcode = 'P0001'; end if;
    if v_o.status = 'cancelled' then raise exception 'this order is cancelled' using errcode = 'P0001'; end if;
    if v_o.delivered_at is not null then raise exception 'order % is already delivered', v_o.number using errcode = 'P0001'; end if;
    if exists (select 1 from public.invoices inv where inv.dispatch_id = d and public.invoice_is_void(inv.id)) then
      raise exception 'this delivery note belongs to a cancelled invoice' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.delivery_stops where dispatch_id = d and status <> 'failed') then
      raise exception 'a delivery note is already on a run' using errcode = 'P0001';
    end if;
    i := i + 1; n := n + 1;
    insert into public.delivery_stops (branch_id, run_id, dispatch_id, seq) values (v_run.branch_id, p_run, d, i);
    update public.dispatches set vehicle_plate = coalesce((select plate from public.vehicles where id = v_run.vehicle_id), v_run.vehicle_text),
           driver_name = coalesce(v_run.driver_name, driver_name), driver_phone = coalesce(v_run.driver_phone, driver_phone)
     where id = d;
  end loop;
  return n;
end $$;

-- Plan a trip: date, vehicle (fleet vehicle or written), driver (staff number, or name + phone), area, drops.
create or replace function public.plan_trip(
  p_branch uuid, p_date date, p_vehicle uuid, p_vehicle_text text, p_driver_no text, p_driver_name text,
  p_driver_phone text, p_area text, p_note text, p_dispatches uuid[]
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_veh uuid; v_text text := nullif(left(trim(coalesce(p_vehicle_text, '')), 40), '');
        v_staff public.staff; v_name text; v_phone text; v_run uuid;
begin
  if p_branch is null or not public.auth_fleet(p_branch) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_vehicle is not null then
    select id into v_veh from public.vehicles where id = p_vehicle and branch_id = p_branch and is_active;
    if v_veh is null then raise exception 'vehicle not found' using errcode = 'P0001'; end if;
    v_text := null;
  elsif v_text is null or length(v_text) < 2 then
    raise exception 'pick a vehicle or write its number plate' using errcode = 'P0001';
  end if;
  if p_date is not null and (p_date < public.local_today() - 7 or p_date > public.local_today() + 60) then
    raise exception 'the trip date must be within the next 60 days' using errcode = 'P0001';
  end if;
  if coalesce(trim(p_driver_no), '') <> '' then
    select * into v_staff from public.staff where id = public.staff_by_no(p_branch, p_driver_no);
    v_name := v_staff.full_name; v_phone := v_staff.phone;
  else
    v_name := nullif(left(trim(coalesce(p_driver_name, '')), 80), '');
    v_phone := nullif(left(trim(coalesce(p_driver_phone, '')), 30), '');
  end if;
  insert into public.delivery_runs (branch_id, vehicle_id, vehicle_text, driver_staff_id, driver_name, driver_phone, area, run_date, note)
  values (p_branch, v_veh, v_text, v_staff.id, v_name, v_phone, nullif(left(trim(coalesce(p_area, '')), 60), ''),
          coalesce(p_date, public.local_today()), nullif(left(trim(coalesce(p_note, '')), 300), ''))
  returning id into v_run;
  perform public._trip_add_stops(v_run, p_dispatches);
  return v_run;
end $$;

-- Add more drops to a trip that has not left yet.
create or replace function public.add_trip_stops(p_run uuid, p_dispatches uuid[]) returns int
language plpgsql security definer set search_path = public as $$
declare v public.delivery_runs;
begin
  select * into v from public.delivery_runs where id = p_run for update;
  if v.id is null or not public.auth_fleet(v.branch_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if v.status <> 'planned' then raise exception 'the run has already left' using errcode = 'P0001'; end if;
  if coalesce(array_length(p_dispatches, 1), 0) = 0 then raise exception 'pick at least one delivery' using errcode = 'P0001'; end if;
  return public._trip_add_stops(p_run, p_dispatches);
end $$;

-- Take a drop off a trip that has not left yet. The order waits for another trip.
create or replace function public.remove_trip_stop(p_stop uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s public.delivery_stops; v public.delivery_runs;
begin
  select * into s from public.delivery_stops where id = p_stop for update;
  if s.id is null or not public.auth_fleet(s.branch_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v from public.delivery_runs where id = s.run_id;
  if v.status <> 'planned' or s.status <> 'pending' then raise exception 'the run has already left' using errcode = 'P0001'; end if;
  delete from public.delivery_stops where id = p_stop;
  update public.delivery_stops x set seq = r.n
    from (select id, row_number() over (order by seq, created_at) n from public.delivery_stops where run_id = s.run_id) r
   where x.id = r.id and x.seq <> r.n;
end $$;

-- Driving order: move a drop one place up or down (open stops only, run not finished).
create or replace function public.move_trip_stop(p_stop uuid, p_up boolean) returns void
language plpgsql security definer set search_path = public as $$
declare s public.delivery_stops; v public.delivery_runs; o public.delivery_stops;
begin
  select * into s from public.delivery_stops where id = p_stop;
  if s.id is null or not public.auth_fleet(s.branch_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v from public.delivery_runs where id = s.run_id for update;
  if v.status = 'done' then raise exception 'the run is finished' using errcode = 'P0001'; end if;
  -- number the stops 1..n first, so a swap is always one step
  update public.delivery_stops x set seq = r.n
    from (select id, row_number() over (order by seq, created_at) n from public.delivery_stops where run_id = s.run_id) r
   where x.id = r.id and x.seq <> r.n;
  select * into s from public.delivery_stops where id = p_stop;
  select * into o from public.delivery_stops where run_id = s.run_id and seq = s.seq + case when p_up then -1 else 1 end;
  if o.id is null then return; end if;
  update public.delivery_stops set seq = o.seq where id = s.id;
  update public.delivery_stops set seq = s.seq where id = o.id;
end $$;

-- 4 ---------------------------------------------------------------------------------------------
-- The one place a stop is closed, for staff and for the driver link. A delivered stop marks the
-- order delivered (a paid order keeps "paid" and gets its delivered time).
create or replace function public._close_stop(p_stop uuid, p_ok boolean, p_received_by text, p_note text,
  p_via text, p_photo text) returns void
language plpgsql security definer set search_path = public as $$
declare s public.delivery_stops; v_run public.delivery_runs;
begin
  select * into s from public.delivery_stops where id = p_stop for update;
  select * into v_run from public.delivery_runs where id = s.run_id for update;
  if s.status <> 'pending' then raise exception 'this stop is already closed' using errcode = 'P0001'; end if;
  if p_ok and coalesce(trim(p_received_by), '') = '' then raise exception 'write who received the goods' using errcode = 'P0001'; end if;
  if not p_ok and coalesce(trim(p_note), '') = '' then raise exception 'write why it was not delivered' using errcode = 'P0001'; end if;
  if p_ok and exists (select 1 from public.invoices inv where inv.dispatch_id = s.dispatch_id and public.invoice_is_void(inv.id)) then
    raise exception 'this delivery note belongs to a cancelled invoice' using errcode = 'P0001';
  end if;
  if p_photo is not null and p_photo !~ ('^' || s.branch_id::text || '/' || s.run_id::text || '/' || s.id::text || '\.(jpg|png)$') then
    raise exception 'photo not accepted' using errcode = 'P0001';
  end if;
  update public.delivery_stops set status = case when p_ok then 'delivered' else 'failed' end,
         received_by = case when p_ok then nullif(left(trim(coalesce(p_received_by, '')), 80), '') end,
         note = nullif(left(trim(coalesce(p_note, '')), 300), ''),
         photo_path = p_photo, closed_via = p_via, closed_at = now(), closed_by = auth.uid()
   where id = p_stop;
  if p_ok then
    update public.orders o set delivered_at = coalesce(o.delivered_at, now()),
           status = case when o.status = 'loaded' then 'delivered'::public.order_status else o.status end
      from public.dispatches d
     where d.id = s.dispatch_id and o.id = d.order_id and o.status <> 'cancelled';
  end if;
  if v_run.status = 'planned' then
    update public.delivery_runs set status = 'on_the_way', started_at = now() where id = v_run.id;
  end if;
  if not exists (select 1 from public.delivery_stops where run_id = s.run_id and status = 'pending') then
    update public.delivery_runs set status = 'done', finished_at = now() where id = s.run_id;
  end if;
end $$;

create or replace function public.close_delivery_stop(p_stop uuid, p_ok boolean, p_received_by text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare s public.delivery_stops; v_run public.delivery_runs;
begin
  select * into s from public.delivery_stops where id = p_stop;
  if s.id is null or not public.auth_fleet(s.branch_id) then
    raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v_run from public.delivery_runs where id = s.run_id;
  if v_run.status = 'planned' then raise exception 'start the run first' using errcode = 'P0001'; end if;
  perform public._close_stop(p_stop, p_ok, p_received_by, p_note, 'staff', null);
end $$;

-- 5 ---------------------------------------------------------------------------------------------
-- Staff: the driver link of a trip. A link that is still valid for at least a day is reused.
create or replace function public.trip_link(p_run uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v public.delivery_runs; v_token text;
begin
  select * into v from public.delivery_runs where id = p_run for update;
  if v.id is null or not public.auth_fleet(v.branch_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if v.status = 'done' then raise exception 'the run is finished' using errcode = 'P0001'; end if;
  select token into v_token from public.delivery_trip_links
   where run_id = p_run and revoked_at is null and expires_at > now() + interval '1 day'
   order by created_at desc limit 1;
  if v_token is not null then return v_token; end if;
  insert into public.delivery_trip_links (branch_id, run_id) values (v.branch_id, p_run) returning token into v_token;
  return v_token;
end $$;

-- Staff: stop every driver link of a trip at once (lost phone, wrong driver).
create or replace function public.revoke_trip_links(p_run uuid) returns int
language plpgsql security definer set search_path = public as $$
declare v public.delivery_runs; n int;
begin
  select * into v from public.delivery_runs where id = p_run;
  if v.id is null or not public.auth_fleet(v.branch_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.delivery_trip_links set revoked_at = now() where run_id = p_run and revoked_at is null;
  get diagnostics n = row_count;
  return n;
end $$;

-- Valid link row for a token, or null.
create or replace function public._trip_link_valid(p_token text) returns public.delivery_trip_links
language plpgsql stable security definer set search_path = public as $$
declare v public.delivery_trip_links;
begin
  if p_token is null or length(p_token) < 40 then return null; end if;
  select * into v from public.delivery_trip_links where token = p_token;
  if v.id is null or v.revoked_at is not null or v.expires_at <= now() then return null; end if;
  return v;
end $$;

-- Public (server key only): what the driver sees. One trip, its stops, bags per product. No money.
create or replace function public.public_trip(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_link public.delivery_trip_links; v_run public.delivery_runs; v_branch public.branches; v_stops jsonb; v_load jsonb;
begin
  if p_token is null or length(p_token) < 40 then return null; end if;
  select * into v_link from public.delivery_trip_links where token = p_token;
  if v_link.id is null then return null; end if;
  if v_link.revoked_at is not null or v_link.expires_at <= now() then return jsonb_build_object('state', 'expired'); end if;
  if not public.rate_limit_hit('trip-view:' || v_link.id::text, 300, 600) then return jsonb_build_object('state', 'busy'); end if;
  select * into v_run from public.delivery_runs where id = v_link.run_id;
  select * into v_branch from public.branches where id = v_run.branch_id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'seq', s.seq, 'status', s.status,
           'customer', c.name, 'phone', c.phone, 'area', c.area, 'address', c.location, 'order', o.number,
           'lines', (select coalesce(jsonb_agg(jsonb_build_object('product', p.name, 'bags', l.bags) order by p.name), '[]'::jsonb)
                       from (select ol.product_id, sum(dl.bags)::int bags from public.dispatch_lines dl
                               join public.order_lines ol on ol.id = dl.order_line_id
                              where dl.dispatch_id = s.dispatch_id group by ol.product_id) l
                       join public.products p on p.id = l.product_id),
           'received_by', s.received_by, 'note', s.note, 'closed_at', s.closed_at, 'photo', s.photo_path is not null
         ) order by s.seq), '[]'::jsonb)
    into v_stops
    from public.delivery_stops s join public.dispatches d on d.id = s.dispatch_id
    join public.orders o on o.id = d.order_id join public.customers c on c.id = o.customer_id
   where s.run_id = v_run.id;

  select coalesce(jsonb_agg(jsonb_build_object('product', p.name, 'bags', t.bags) order by p.name), '[]'::jsonb)
    into v_load
    from (select ol.product_id, sum(dl.bags)::int bags
            from public.delivery_stops s join public.dispatch_lines dl on dl.dispatch_id = s.dispatch_id
            join public.order_lines ol on ol.id = dl.order_line_id
           where s.run_id = v_run.id group by ol.product_id) t
    join public.products p on p.id = t.product_id;

  return jsonb_build_object('state', 'ok',
    'trip', jsonb_build_object('number', v_run.number, 'date', v_run.run_date, 'status', v_run.status, 'area', v_run.area,
      'vehicle', coalesce((select plate from public.vehicles where id = v_run.vehicle_id), v_run.vehicle_text),
      'driver', v_run.driver_name, 'note', v_run.note, 'expires_at', v_link.expires_at),
    'branch', jsonb_build_object('name', v_branch.name, 'phone', nullif(trim(coalesce(v_branch.whatsapp_number, '')), '')),
    'stops', v_stops, 'load', v_load);
end $$;

-- Public (server key only): the storage key (without extension) for the photo of an open stop.
create or replace function public.public_trip_photo_key(p_token text, p_stop uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_link public.delivery_trip_links; s public.delivery_stops;
begin
  v_link := public._trip_link_valid(p_token);
  if v_link.id is null then raise exception 'link expired' using errcode = 'P0001'; end if;
  select * into s from public.delivery_stops where id = p_stop and run_id = v_link.run_id;
  if s.id is null then raise exception 'stop not found' using errcode = 'P0001'; end if;
  if s.status <> 'pending' then raise exception 'this stop is already closed' using errcode = 'P0001'; end if;
  return s.branch_id::text || '/' || s.run_id::text || '/' || s.id::text;
end $$;

-- Public (server key only): the driver closes one stop of the link's trip.
create or replace function public.public_trip_close_stop(p_token text, p_stop uuid, p_ok boolean, p_received_by text,
  p_reason text, p_photo text default null) returns text
language plpgsql security definer set search_path = public as $$
declare v_link public.delivery_trip_links; s public.delivery_stops;
begin
  v_link := public._trip_link_valid(p_token);
  if v_link.id is null then raise exception 'link expired' using errcode = 'P0001'; end if;
  if not public.rate_limit_hit('trip-act:' || v_link.id::text, 60, 600) then
    raise exception 'too many tries, wait a few minutes' using errcode = 'P0001'; end if;
  select * into s from public.delivery_stops where id = p_stop and run_id = v_link.run_id;
  if s.id is null then raise exception 'stop not found' using errcode = 'P0001'; end if;
  perform public._close_stop(p_stop, coalesce(p_ok, false), p_received_by, p_reason, 'link', p_photo);
  return case when p_ok then 'delivered' else 'failed' end;
end $$;

-- 6 ---------------------------------------------------------------------------------------------
revoke execute on function public._trip_add_stops(uuid, uuid[]), public._close_stop(uuid, boolean, text, text, text, text),
  public._trip_link_valid(text) from public, anon, authenticated;
revoke execute on function public.plan_trip(uuid, date, uuid, text, text, text, text, text, text, uuid[]),
  public.add_trip_stops(uuid, uuid[]), public.remove_trip_stop(uuid), public.move_trip_stop(uuid, boolean),
  public.trip_link(uuid), public.revoke_trip_links(uuid), public.close_delivery_stop(uuid, boolean, text, text) from public, anon;
grant execute on function public.plan_trip(uuid, date, uuid, text, text, text, text, text, text, uuid[]),
  public.add_trip_stops(uuid, uuid[]), public.remove_trip_stop(uuid), public.move_trip_stop(uuid, boolean),
  public.trip_link(uuid), public.revoke_trip_links(uuid), public.close_delivery_stop(uuid, boolean, text, text) to authenticated;
revoke execute on function public.public_trip(text), public.public_trip_photo_key(text, uuid),
  public.public_trip_close_stop(text, uuid, boolean, text, text, text) from public, anon, authenticated;
grant execute on function public.public_trip(text), public.public_trip_photo_key(text, uuid),
  public.public_trip_close_stop(text, uuid, boolean, text, text, text) to service_role;
