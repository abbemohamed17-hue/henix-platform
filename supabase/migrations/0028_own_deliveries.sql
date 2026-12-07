-- Own delivery vehicles: vehicles, delivery runs (DR-) with stops = dispatched orders, proof of delivery.
alter table public.doc_numbers drop constraint doc_numbers_doc_type_check;
alter table public.doc_numbers add constraint doc_numbers_doc_type_check check (doc_type in
  ('EMP', 'RCV', 'ORD', 'DN', 'INV', 'PAY', 'CNT', 'GRN', 'SPY', 'BAT', 'LS', 'SLP', 'FLT', 'WO', 'WST', 'DR'));

create table public.vehicles (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  plate text not null check (length(trim(plate)) between 2 and 20),
  name text check (length(name) <= 80),
  capacity_bags int check (capacity_bags > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (branch_id, plate)
);

create table public.delivery_runs (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  number text unique,
  vehicle_id uuid not null references public.vehicles(id),
  driver_staff_id uuid references public.staff(id),
  run_date date not null default public.local_today(),
  status text not null default 'planned' check (status in ('planned', 'on_the_way', 'done')),
  started_at timestamptz,
  finished_at timestamptz,
  note text check (length(note) <= 300),
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.delivery_runs (branch_id, run_date);

create table public.delivery_stops (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  run_id uuid not null references public.delivery_runs(id),
  dispatch_id uuid not null unique references public.dispatches(id),
  seq int not null default 0,
  status text not null default 'pending' check (status in ('pending', 'delivered', 'failed')),
  received_by text check (length(received_by) <= 80),
  note text check (length(note) <= 300),
  closed_at timestamptz,
  closed_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index on public.delivery_stops (run_id);

create or replace function public.auth_fleet(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.auth_can(array['owner', 'storekeeper', 'sales_clerk']::public.app_role[], b)
$$;

create or replace function public.delivery_run_number() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.number is null then new.number := public.next_doc_number(new.branch_id, 'DR'); end if;
  return new;
end $$;
create trigger set_number before insert on public.delivery_runs for each row execute function public.delivery_run_number();

-- Plan a run: vehicle, driver (staff number, optional) and the dispatched orders to drop.
create or replace function public.plan_delivery_run(p_vehicle uuid, p_driver_no text, p_dispatches uuid[], p_date date default null, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_v public.vehicles; v_run uuid; v_driver uuid; d uuid; i int := 0;
begin
  select * into v_v from public.vehicles where id = p_vehicle and is_active;
  if v_v.id is null then raise exception 'vehicle not found' using errcode = 'P0001'; end if;
  if not public.auth_fleet(v_v.branch_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if coalesce(array_length(p_dispatches, 1), 0) = 0 then raise exception 'pick at least one delivery' using errcode = 'P0001'; end if;
  if coalesce(trim(p_driver_no), '') <> '' then v_driver := public.staff_by_no(v_v.branch_id, p_driver_no); end if;
  insert into public.delivery_runs (branch_id, vehicle_id, driver_staff_id, run_date, note)
  values (v_v.branch_id, v_v.id, v_driver, coalesce(p_date, public.local_today()), nullif(trim(coalesce(p_note, '')), ''))
  returning id into v_run;
  foreach d in array p_dispatches loop
    i := i + 1;
    if not exists (select 1 from public.dispatches where id = d and branch_id = v_v.branch_id) then
      raise exception 'delivery note not found in this branch' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.delivery_stops where dispatch_id = d) then
      raise exception 'a delivery note is already on a run' using errcode = 'P0001';
    end if;
    insert into public.delivery_stops (branch_id, run_id, dispatch_id, seq) values (v_v.branch_id, v_run, d, i);
  end loop;
  update public.dispatches set vehicle_plate = v_v.plate,
         driver_name = coalesce((select full_name from public.staff where id = v_driver), driver_name),
         driver_phone = coalesce((select phone from public.staff where id = v_driver), driver_phone)
   where id = any(p_dispatches);
  return v_run;
end $$;

create or replace function public.start_delivery_run(p_run uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v public.delivery_runs;
begin
  select * into v from public.delivery_runs where id = p_run for update;
  if v.id is null or not public.auth_in_branch(v.branch_id) or public.auth_role() = 'accountant' then
    raise exception 'not allowed' using errcode = '42501'; end if;
  if v.status <> 'planned' then raise exception 'the run has already left' using errcode = 'P0001'; end if;
  update public.delivery_runs set status = 'on_the_way', started_at = now() where id = p_run;
end $$;

-- Proof of delivery: who received it, or why it failed. The run closes when every stop is closed.
create or replace function public.close_delivery_stop(p_stop uuid, p_ok boolean, p_received_by text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare s public.delivery_stops; v_run public.delivery_runs;
begin
  select * into s from public.delivery_stops where id = p_stop for update;
  if s.id is null or not public.auth_in_branch(s.branch_id) or public.auth_role() = 'accountant' then
    raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v_run from public.delivery_runs where id = s.run_id;
  if v_run.status = 'planned' then raise exception 'start the run first' using errcode = 'P0001'; end if;
  if s.status <> 'pending' then raise exception 'this stop is already closed' using errcode = 'P0001'; end if;
  if p_ok and coalesce(trim(p_received_by), '') = '' then raise exception 'write who received the goods' using errcode = 'P0001'; end if;
  if not p_ok and coalesce(trim(p_note), '') = '' then raise exception 'write why it was not delivered' using errcode = 'P0001'; end if;
  update public.delivery_stops set status = case when p_ok then 'delivered' else 'failed' end,
         received_by = nullif(trim(coalesce(p_received_by, '')), ''), note = nullif(trim(coalesce(p_note, '')), ''),
         closed_at = now(), closed_by = auth.uid()
   where id = p_stop;
  if not exists (select 1 from public.delivery_stops where run_id = s.run_id and status = 'pending') then
    update public.delivery_runs set status = 'done', finished_at = now() where id = s.run_id;
  end if;
end $$;

revoke execute on function public.auth_fleet(uuid), public.plan_delivery_run(uuid, text, uuid[], date, text),
  public.start_delivery_run(uuid), public.close_delivery_stop(uuid, boolean, text, text) from public, anon;
grant execute on function public.auth_fleet(uuid), public.plan_delivery_run(uuid, text, uuid[], date, text),
  public.start_delivery_run(uuid), public.close_delivery_stop(uuid, boolean, text, text) to authenticated;
revoke execute on function public.delivery_run_number() from public, anon, authenticated;

alter table public.vehicles enable row level security;
alter table public.delivery_runs enable row level security;
alter table public.delivery_stops enable row level security;
create policy vehicles_read on public.vehicles for select to authenticated using (public.auth_maint_read(branch_id));
create policy vehicles_insert on public.vehicles for insert to authenticated with check (public.auth_can(array['owner','storekeeper']::public.app_role[], branch_id));
create policy vehicles_update on public.vehicles for update to authenticated
  using (public.auth_can(array['owner','storekeeper']::public.app_role[], branch_id))
  with check (public.auth_can(array['owner','storekeeper']::public.app_role[], branch_id));
create policy delivery_runs_read on public.delivery_runs for select to authenticated using (public.auth_maint_read(branch_id));
create policy delivery_stops_read on public.delivery_stops for select to authenticated using (public.auth_maint_read(branch_id));
-- runs and stops change only through the functions above.

create trigger audit after insert or update on public.vehicles for each row execute function public.audit_row();
create trigger audit after insert or update on public.delivery_runs for each row execute function public.audit_row();
create trigger audit after insert or update on public.delivery_stops for each row execute function public.audit_row();
