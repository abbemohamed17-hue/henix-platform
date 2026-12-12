-- Phase 7: maintenance at a mill. Machines, fault reports, work orders and downtime.
-- Records only: nothing here talks to a machine (no sensors, no scales).
-- Anyone working at the branch can report a fault; owner, storekeeper and production
-- operator plan and close the work. The accountant with the "mill" tick reads.

alter table public.doc_numbers drop constraint doc_numbers_doc_type_check;
alter table public.doc_numbers add constraint doc_numbers_doc_type_check check (doc_type in
  ('EMP', 'RCV', 'ORD', 'DN', 'INV', 'PAY', 'CNT', 'GRN', 'SPY', 'BAT', 'LS', 'SLP', 'FLT', 'WO'));

create or replace function public.auth_maint(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.auth_can(array['owner', 'storekeeper', 'production_operator']::public.app_role[], b)
$$;
create or replace function public.auth_maint_read(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select (public.auth_in_branch(b) and public.auth_role() <> 'accountant') or public.auth_accountant_can('mill', b)
$$;

create table public.machines (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  code text not null,
  name text not null,
  area text,
  service_every_days int check (service_every_days is null or service_every_days > 0),
  last_service_on date,
  next_service_on date,
  is_active boolean not null default true,
  note text,
  created_at timestamptz not null default now(),
  unique (branch_id, code)
);

create table public.fault_reports (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  number text unique,
  machine_id uuid not null references public.machines(id),
  description text not null check (length(trim(description)) > 0),
  severity text not null default 'medium' check (severity in ('low', 'medium', 'high')),
  stops_machine boolean not null default false,
  status text not null default 'open' check (status in ('open', 'in_work', 'closed')),
  reported_by uuid default auth.uid(),
  reported_at timestamptz not null default now(),
  closed_at timestamptz
);
create index on public.fault_reports (branch_id, status);

create table public.work_orders (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  number text unique,
  machine_id uuid not null references public.machines(id),
  fault_id uuid references public.fault_reports(id),
  kind text not null default 'repair' check (kind in ('repair', 'service')),
  description text not null,
  assigned_to uuid references public.staff(id),
  due_on date,
  status text not null default 'open' check (status in ('open', 'done', 'cancelled')),
  labour_hours numeric(6,1) check (labour_hours is null or labour_hours >= 0),
  parts_cost_minor bigint check (parts_cost_minor is null or parts_cost_minor >= 0),
  currency text check (currency in ('USD', 'KES')),
  result_note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  done_at timestamptz
);
create index on public.work_orders (branch_id, status);

create table public.downtime (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  machine_id uuid not null references public.machines(id),
  fault_id uuid references public.fault_reports(id),
  work_order_id uuid references public.work_orders(id),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  reason text,
  check (ended_at is null or ended_at >= started_at)
);
create unique index downtime_one_open on public.downtime (machine_id) where ended_at is null;

-- branch of every child row comes from the machine
create or replace function public.maint_branch_of_machine() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  select branch_id into new.branch_id from public.machines where id = new.machine_id;
  if new.branch_id is null then raise exception 'machine not found'; end if;
  return new;
end $$;
do $$
declare t text;
begin
  foreach t in array array['fault_reports', 'work_orders', 'downtime'] loop
    execute format('create trigger set_branch before insert or update of machine_id on public.%I
      for each row execute function public.maint_branch_of_machine()', t);
  end loop;
  foreach t in array array['machines', 'fault_reports', 'work_orders', 'downtime'] loop
    execute format('create trigger audit after insert or update or delete on public.%I
      for each row execute function public.audit_row()', t);
  end loop;
end $$;
create trigger set_number before insert on public.fault_reports
  for each row execute function public.mill_set_number('FLT');
create trigger set_number before insert on public.work_orders
  for each row execute function public.mill_set_number('WO');

-- ---------------------------------------------------------------- functions
create or replace function public.report_fault(p_machine uuid, p_description text, p_severity text default 'medium',
  p_stops boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_branch uuid; v_id uuid;
begin
  select branch_id into v_branch from public.machines where id = p_machine and is_active;
  if v_branch is null or not public.auth_in_branch(v_branch) or public.auth_role() = 'accountant' then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if coalesce(trim(p_description), '') = '' then raise exception 'describe the fault'; end if;
  insert into public.fault_reports (machine_id, description, severity, stops_machine)
  values (p_machine, trim(p_description), coalesce(p_severity, 'medium'), coalesce(p_stops, false))
  returning id into v_id;
  if p_stops then
    insert into public.downtime (machine_id, fault_id, reason) values (p_machine, v_id, left(trim(p_description), 200))
    on conflict do nothing;
  end if;
  return v_id;
end $$;

create or replace function public.create_work_order(p_machine uuid, p_kind text, p_description text,
  p_fault uuid default null, p_assigned uuid default null, p_due date default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_branch uuid; v_id uuid;
begin
  select branch_id into v_branch from public.machines where id = p_machine;
  if v_branch is null or not public.auth_maint(v_branch) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_fault is not null and not exists (select 1 from public.fault_reports where id = p_fault and machine_id = p_machine) then
    raise exception 'fault belongs to another machine';
  end if;
  if p_assigned is not null and not exists (select 1 from public.staff where id = p_assigned and branch_id = v_branch) then
    raise exception 'assign someone from this branch';
  end if;
  insert into public.work_orders (machine_id, fault_id, kind, description, assigned_to, due_on)
  values (p_machine, p_fault, coalesce(p_kind, 'repair'), coalesce(nullif(trim(p_description), ''), 'Work'), p_assigned, p_due)
  returning id into v_id;
  if p_fault is not null then update public.fault_reports set status = 'in_work' where id = p_fault and status = 'open'; end if;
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
  update public.downtime set ended_at = now(), work_order_id = coalesce(work_order_id, p_order)
   where machine_id = v.machine_id and ended_at is null;
  if v.kind = 'service' then
    select * into m from public.machines where id = v.machine_id;
    update public.machines set last_service_on = current_date,
      next_service_on = case when m.service_every_days is not null then current_date + m.service_every_days end
     where id = v.machine_id;
  end if;
  return p_order;
end $$;

create or replace function public.set_machine_down(p_machine uuid, p_down boolean, p_reason text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_branch uuid; v_id uuid;
begin
  select branch_id into v_branch from public.machines where id = p_machine;
  if v_branch is null or not public.auth_maint(v_branch) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_down then
    insert into public.downtime (machine_id, reason) values (p_machine, nullif(trim(coalesce(p_reason, '')), ''))
    on conflict do nothing returning id into v_id;
  else
    update public.downtime set ended_at = now() where machine_id = p_machine and ended_at is null returning id into v_id;
  end if;
  return v_id;
end $$;

revoke execute on function public.auth_maint(uuid), public.auth_maint_read(uuid), public.maint_branch_of_machine(),
  public.report_fault(uuid, text, text, boolean), public.create_work_order(uuid, text, text, uuid, uuid, date),
  public.close_work_order(uuid, numeric, bigint, text), public.set_machine_down(uuid, boolean, text) from public, anon;
revoke execute on function public.maint_branch_of_machine() from authenticated;
grant execute on function public.auth_maint(uuid), public.auth_maint_read(uuid),
  public.report_fault(uuid, text, text, boolean), public.create_work_order(uuid, text, text, uuid, uuid, date),
  public.close_work_order(uuid, numeric, bigint, text), public.set_machine_down(uuid, boolean, text) to authenticated;

-- ---------------------------------------------------------------- views
-- One line per machine: status now, open faults and work, downtime hours this month.
create view public.machine_status with (security_invoker = true) as
select m.id, m.branch_id, m.code, m.name, m.area, m.is_active, m.service_every_days, m.last_service_on, m.next_service_on,
  case when exists (select 1 from public.downtime d where d.machine_id = m.id and d.ended_at is null) then 'down'
       when exists (select 1 from public.work_orders w where w.machine_id = m.id and w.status = 'open') then 'attention'
       else 'running' end as status,
  (select count(*) from public.fault_reports f where f.machine_id = m.id and f.status <> 'closed') as open_faults,
  (select count(*) from public.work_orders w where w.machine_id = m.id and w.status = 'open') as open_orders,
  round(coalesce((select sum(extract(epoch from (least(coalesce(d.ended_at, now()), now()) - greatest(d.started_at, date_trunc('month', now())))))
     from public.downtime d where d.machine_id = m.id and coalesce(d.ended_at, now()) >= date_trunc('month', now())), 0) / 3600, 1) as down_hours_month
from public.machines m;

-- ---------------------------------------------------------------- RLS
alter table public.machines enable row level security;
alter table public.fault_reports enable row level security;
alter table public.work_orders enable row level security;
alter table public.downtime enable row level security;

create policy machines_read on public.machines for select to authenticated using (public.auth_maint_read(branch_id));
create policy machines_write on public.machines for insert to authenticated with check (public.auth_maint(branch_id));
create policy machines_update on public.machines for update to authenticated
  using (public.auth_maint(branch_id)) with check (public.auth_maint(branch_id));
create policy fault_reports_read on public.fault_reports for select to authenticated using (public.auth_maint_read(branch_id));
create policy work_orders_read on public.work_orders for select to authenticated using (public.auth_maint_read(branch_id));
create policy downtime_read on public.downtime for select to authenticated using (public.auth_maint_read(branch_id));

revoke all on public.machines, public.fault_reports, public.work_orders, public.downtime, public.machine_status from anon;
revoke insert, update, delete, truncate on public.fault_reports, public.work_orders, public.downtime from authenticated;
revoke delete, truncate on public.machines from authenticated;
