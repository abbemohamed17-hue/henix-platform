-- Morning meeting board for a mill: important messages with a validity period, and
-- lockouts (an area or machine closed for work, with risk level and expected end).
-- The board itself only reads existing tables (batches, downtime, machines, waste, logbook).

-- Owner, storekeeper, production operator, HR and the mechanic post messages and lockouts.
create or replace function public.auth_board(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.auth_can(array['owner', 'storekeeper', 'production_operator', 'hr', 'mechanic']::public.app_role[], b)
$$;

-- ---------------------------------------------------------------- important messages
create table public.site_messages (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  title text not null check (length(trim(title)) between 2 and 120),
  body text check (length(body) <= 600),
  level text not null default 'info' check (level in ('info', 'warning', 'urgent')),
  valid_from date not null default public.local_today(),
  valid_to date not null,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  check (valid_to >= valid_from),
  check (valid_to <= valid_from + 366)
);
create index on public.site_messages (branch_id, valid_to);

alter table public.site_messages enable row level security;
create policy site_messages_read on public.site_messages for select to authenticated using (public.auth_maint_read(branch_id));
create policy site_messages_insert on public.site_messages for insert to authenticated with check (public.auth_board(branch_id));
-- update only to end a message early (or correct it); never deleted
create policy site_messages_update on public.site_messages for update to authenticated
  using (public.auth_board(branch_id)) with check (public.auth_board(branch_id));
revoke all on public.site_messages from anon;
revoke delete, truncate on public.site_messages from authenticated;
create trigger audit after insert or update on public.site_messages for each row execute function public.audit_row();

-- ---------------------------------------------------------------- lockouts
create table public.lockouts (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  area text not null check (length(trim(area)) between 2 and 80),
  machine_id uuid references public.machines(id),
  reason text not null check (length(trim(reason)) between 2 and 300),
  risk text not null default 'medium' check (risk in ('low', 'medium', 'high')),
  started_at timestamptz not null default now(),
  expected_end_at timestamptz,
  ended_at timestamptz,
  staff_id uuid not null references public.staff(id),       -- holds the lock
  ended_staff_id uuid references public.staff(id),          -- removed the lock
  created_by uuid references public.profiles(id) default auth.uid(),
  check (expected_end_at is null or expected_end_at > started_at),
  check (ended_at is null or ended_at >= started_at),
  check ((ended_at is null) = (ended_staff_id is null))
);
create index on public.lockouts (branch_id) where ended_at is null;

alter table public.lockouts enable row level security;
create policy lockouts_read on public.lockouts for select to authenticated using (public.auth_maint_read(branch_id));
-- written only by start_lockout / end_lockout
revoke all on public.lockouts from anon;
revoke insert, update, delete, truncate on public.lockouts from authenticated;
create trigger audit after insert or update on public.lockouts for each row execute function public.audit_row();

-- Close an area or a machine for work. The person holding the lock gives their staff number.
create or replace function public.start_lockout(p_branch uuid, p_area text, p_machine uuid, p_reason text,
  p_risk text, p_expected_end timestamptz, p_staff_no text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_area text := nullif(trim(coalesce(p_area, '')), ''); v_staff uuid; v_id uuid;
begin
  if not public.auth_board(p_branch) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_machine is not null then
    select coalesce(v_area, nullif(trim(coalesce(area, '')), ''), code || ' ' || name) into v_area
      from public.machines where id = p_machine and branch_id = p_branch;
    if v_area is null then raise exception 'machine not found in this branch' using errcode = 'P0001'; end if;
  end if;
  if v_area is null then raise exception 'say which area is locked' using errcode = 'P0001'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'write why it is locked' using errcode = 'P0001'; end if;
  if p_expected_end is not null and p_expected_end <= now() then
    raise exception 'expected end must be later than now' using errcode = 'P0001';
  end if;
  v_staff := public.staff_by_no(p_branch, p_staff_no);
  insert into public.lockouts (branch_id, area, machine_id, reason, risk, expected_end_at, staff_id)
  values (p_branch, v_area, p_machine, trim(p_reason), coalesce(p_risk, 'medium'), p_expected_end, v_staff)
  returning id into v_id;
  return v_id;
end $$;

-- Remove a lock when the work is done and the area is safe again.
create or replace function public.end_lockout(p_id uuid, p_staff_no text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v public.lockouts; v_staff uuid;
begin
  select * into v from public.lockouts where id = p_id for update;
  if v.id is null or not public.auth_board(v.branch_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if v.ended_at is not null then raise exception 'lockout is already removed' using errcode = 'P0001'; end if;
  v_staff := public.staff_by_no(v.branch_id, p_staff_no);
  update public.lockouts set ended_at = now(), ended_staff_id = v_staff where id = p_id;
  return p_id;
end $$;

revoke execute on function public.auth_board(uuid), public.start_lockout(uuid, text, uuid, text, text, timestamptz, text),
  public.end_lockout(uuid, text) from public, anon;
grant execute on function public.auth_board(uuid), public.start_lockout(uuid, text, uuid, text, text, timestamptz, text),
  public.end_lockout(uuid, text) to authenticated;

-- Department pages list who works there: add the department (not address or phone) to staff_names.
create or replace view public.staff_names as
select s.id, s.staff_no, s.full_name, s.branch_id, s.department, s.is_active
from public.staff s
where public.auth_in_branch(s.branch_id);
revoke all on public.staff_names from anon;
