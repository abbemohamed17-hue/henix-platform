-- Departments on staff, daily routines per department (ticked with a staff number), aflatoxin on deliveries.
alter table public.staff add column if not exists department text
  check (department in ('production','stock','sales','gate','machines','service','transport','safety','quality','office','people','other'));
alter table public.deliveries add column if not exists aflatoxin_ppb numeric(6,1) check (aflatoxin_ppb between 0 and 10000);

create table public.routine_tasks (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  department text not null check (department in ('production','stock','sales','gate','machines','service','transport','safety','quality','office','people','other')),
  title text not null check (length(trim(title)) between 2 and 160),
  shift text check (shift in ('morning','day','evening','night')),
  sort int not null default 0,
  is_active boolean not null default true,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.routine_tasks (branch_id, department);

create table public.routine_checks (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  task_id uuid not null references public.routine_tasks(id),
  day date not null,
  staff_id uuid not null references public.staff(id),
  note text check (length(note) <= 300),
  problem boolean not null default false,
  done_by uuid references public.profiles(id) default auth.uid(),
  done_at timestamptz not null default now(),
  unique (task_id, day)
);
create index on public.routine_checks (branch_id, day);

create or replace function public.local_today() returns date
language sql stable as $$ select (now() at time zone 'Africa/Nairobi')::date $$;

-- Owner, storekeeper and HR manage the routine list of their branch.
create or replace function public.auth_routines(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.auth_can(array['owner', 'storekeeper', 'hr']::public.app_role[], b)
$$;

-- Tick today's routine with the doer's staff number. A note marked as a problem also goes to the logbook.
create or replace function public.tick_routine(p_task uuid, p_staff_no text, p_note text default null, p_problem boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_t public.routine_tasks; v_staff uuid; v_id uuid;
begin
  select * into v_t from public.routine_tasks where id = p_task and is_active;
  if v_t.id is null then raise exception 'routine not found' using errcode = 'P0001'; end if;
  if not public.auth_in_branch(v_t.branch_id) or public.auth_role() = 'accountant' then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  v_staff := public.staff_by_no(v_t.branch_id, p_staff_no);
  if p_problem and coalesce(trim(p_note), '') = '' then raise exception 'write what the problem is' using errcode = 'P0001'; end if;
  insert into public.routine_checks (branch_id, task_id, day, staff_id, note, problem)
  values (v_t.branch_id, v_t.id, public.local_today(), v_staff, nullif(trim(coalesce(p_note, '')), ''), coalesce(p_problem, false))
  on conflict (task_id, day) do nothing
  returning id into v_id;
  if v_id is null then raise exception 'already done today' using errcode = 'P0001'; end if;
  if p_problem then
    insert into public.log_entries (branch_id, category, body, staff_id)
    values (v_t.branch_id, v_t.department, 'Routine "' || v_t.title || '": ' || trim(p_note), v_staff);
  end if;
  return v_id;
end $$;
revoke execute on function public.tick_routine(uuid, text, text, boolean) from public, anon;

alter table public.routine_tasks enable row level security;
alter table public.routine_checks enable row level security;
create policy routine_tasks_read on public.routine_tasks for select to authenticated using (public.auth_maint_read(branch_id));
create policy routine_tasks_insert on public.routine_tasks for insert to authenticated with check (public.auth_routines(branch_id));
create policy routine_tasks_update on public.routine_tasks for update to authenticated
  using (public.auth_routines(branch_id)) with check (public.auth_routines(branch_id));
create policy routine_checks_read on public.routine_checks for select to authenticated using (public.auth_maint_read(branch_id));
-- routine_checks: written only by tick_routine; never updated or deleted.

create trigger audit after insert or update on public.routine_tasks for each row execute function public.audit_row();
create trigger audit after insert on public.routine_checks for each row execute function public.audit_row();
grant execute on function public.tick_routine(uuid, text, text, boolean) to authenticated;
revoke execute on function public.local_today(), public.auth_routines(uuid) from public, anon;
grant execute on function public.local_today(), public.auth_routines(uuid) to authenticated;
