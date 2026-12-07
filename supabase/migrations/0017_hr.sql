-- Phase 6: HR module. Leave, shifts, attendance, staff documents, pay records.
-- Built on the staff register; nothing in it changes. Pay is recorded, not calculated.
-- Salary data is the most sensitive data here: a staff member only ever sees their own.

alter table public.doc_numbers drop constraint doc_numbers_doc_type_check;
alter table public.doc_numbers add constraint doc_numbers_doc_type_check check (doc_type in
  ('EMP', 'RCV', 'ORD', 'DN', 'INV', 'PAY', 'CNT', 'GRN', 'SPY', 'BAT', 'LS', 'SLP'));

-- HR staff (owner everywhere, hr in own branch)
create or replace function public.auth_hr(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.auth_can(array['owner','hr']::public.app_role[], b)
$$;
-- The caller's own staff row (and the login is active)
create or replace function public.auth_is_me(p_staff uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.auth_is_active() and p_staff is not null and p_staff = public.auth_staff_id()
$$;

-- ---------------------------------------------------------------- tables
create table public.leave_types (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),   -- rules differ per country
  name text not null,
  days_per_year numeric(5,1) not null default 0 check (days_per_year >= 0),
  is_paid boolean not null default true,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (branch_id, name)
);

create table public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  staff_id uuid not null references public.staff(id),
  leave_type_id uuid not null references public.leave_types(id),
  from_date date not null,
  to_date date not null,
  days numeric(5,1) not null check (days > 0),
  reason text,
  status text not null default 'requested' check (status in ('requested', 'approved', 'declined', 'cancelled')),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (to_date >= from_date)
);
create index on public.leave_requests (branch_id, from_date desc);
create index on public.leave_requests (staff_id);

create table public.shifts (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  staff_id uuid not null references public.staff(id),
  date date not null,
  starts_at time not null,
  ends_at time not null,
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (staff_id, date, starts_at)
);
create index on public.shifts (branch_id, date);

create table public.attendance (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  staff_id uuid not null references public.staff(id),
  date date not null default current_date,
  checked_in_at timestamptz,
  checked_out_at timestamptz,
  status text not null default 'present' check (status in ('present', 'absent', 'late', 'leave')),
  note text,
  recorded_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (staff_id, date)
);
create index on public.attendance (branch_id, date desc);

create table public.staff_documents (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  staff_id uuid not null references public.staff(id),
  kind text not null check (kind in ('contract', 'id', 'certificate', 'other')),
  title text,
  storage_path text,
  valid_until date,
  uploaded_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.staff_documents (staff_id);

create table public.salaries (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  staff_id uuid not null references public.staff(id),
  amount_minor bigint not null check (amount_minor >= 0),
  currency text not null check (currency in ('USD', 'KES')),
  period text not null default 'month' check (period in ('month', 'week', 'day')),
  valid_from date not null default current_date,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.salaries (staff_id, valid_from desc);

create table public.salary_payments (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  number text unique,
  staff_id uuid not null references public.staff(id),
  period_from date not null,
  period_to date not null,
  gross_minor bigint not null check (gross_minor >= 0),
  deductions_minor bigint not null default 0 check (deductions_minor >= 0),
  net_minor bigint not null check (net_minor >= 0),
  currency text not null check (currency in ('USD', 'KES')),
  method public.payment_method not null,
  paid_on date not null default current_date,
  payslip_path text,
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (period_to >= period_from),
  check (net_minor = gross_minor - deductions_minor)
);
create index on public.salary_payments (branch_id, paid_on desc);
create index on public.salary_payments (staff_id);

-- a row's branch is always the staff member's branch
create or replace function public.hr_branch_of_staff() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  select branch_id into new.branch_id from public.staff where id = new.staff_id;
  if new.branch_id is null then raise exception 'staff member has no branch'; end if;
  return new;
end $$;
do $$
declare t text;
begin
  foreach t in array array['leave_requests', 'shifts', 'attendance', 'staff_documents', 'salaries', 'salary_payments'] loop
    execute format('create trigger set_branch before insert or update of staff_id on public.%I
      for each row execute function public.hr_branch_of_staff()', t);
    execute format('create trigger audit after insert or update or delete on public.%I
      for each row execute function public.audit_row()', t);
  end loop;
end $$;
create trigger audit after insert or update or delete on public.leave_types for each row execute function public.audit_row();
create trigger set_number before insert on public.salary_payments
  for each row execute function public.mill_set_number('SLP');
create trigger salary_payments_append_only before update or delete on public.salary_payments
  for each row execute function public.forbid_change();
create trigger salaries_append_only before update or delete on public.salaries
  for each row execute function public.forbid_change();

-- leave requests: only status changes through the functions below
create or replace function public.leave_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'leave requests are not deleted: cancel instead' using errcode = '42501'; end if;
  if tg_op = 'INSERT' then
    if new.status <> 'requested' or new.decided_at is not null then
      raise exception 'a new leave request starts as requested' using errcode = '42501';
    end if;
    return new;
  end if;
  if coalesce(current_setting('henix.deciding', true), '') <> '1' then
    raise exception 'use the leave functions' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger leave_requests_guard before insert or update or delete on public.leave_requests
  for each row execute function public.leave_guard();

-- ---------------------------------------------------------------- functions
-- Working days between two dates (Monday to Saturday; Sunday is off in both countries).
create or replace function public.leave_days(p_from date, p_to date) returns numeric
language sql immutable as $$
  select count(*)::numeric from generate_series(p_from, p_to, interval '1 day') d where extract(isodow from d) <> 7
$$;

-- A staff member asks for leave for themselves; HR or the owner may ask on someone's behalf.
create or replace function public.request_leave(p_type uuid, p_from date, p_to date, p_reason text default null, p_staff uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_staff uuid := coalesce(p_staff, public.auth_staff_id()); v_branch uuid; v_days numeric; v_id uuid;
begin
  select branch_id into v_branch from public.staff where id = v_staff;
  if v_branch is null then raise exception 'not allowed' using errcode = '42501'; end if;
  if not (public.auth_is_me(v_staff) or public.auth_hr(v_branch)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.leave_types where id = p_type and branch_id = v_branch and is_active) then
    raise exception 'pick a leave type';
  end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'the last day must be on or after the first day'; end if;
  if exists (select 1 from public.leave_requests where staff_id = v_staff and status in ('requested', 'approved')
             and daterange(from_date, to_date, '[]') && daterange(p_from, p_to, '[]')) then
    raise exception 'these days overlap another leave request';
  end if;
  v_days := public.leave_days(p_from, p_to);
  if v_days = 0 then raise exception 'these days are all Sundays'; end if;
  insert into public.leave_requests (staff_id, branch_id, leave_type_id, from_date, to_date, days, reason)
  values (v_staff, v_branch, p_type, p_from, p_to, v_days, nullif(trim(coalesce(p_reason, '')), ''))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.decide_leave(p_request uuid, p_approve boolean, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v public.leave_requests;
begin
  select * into v from public.leave_requests where id = p_request for update;
  if v.id is null then raise exception 'leave request not found'; end if;
  if not public.auth_hr(v.branch_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if public.auth_is_me(v.staff_id) and public.auth_role() <> 'owner' then
    raise exception 'not allowed: someone else decides your own leave' using errcode = '42501';
  end if;
  if v.status <> 'requested' then raise exception 'this request is already %', v.status; end if;
  perform set_config('henix.deciding', '1', true);
  update public.leave_requests set status = case when p_approve then 'approved' else 'declined' end,
    decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(coalesce(p_note, '')), '')
  where id = p_request;
  perform set_config('henix.deciding', '', true);
  return p_request;
end $$;

-- The staff member cancels their own request (HR may cancel any in their branch, also approved).
create or replace function public.cancel_leave(p_request uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare v public.leave_requests;
begin
  select * into v from public.leave_requests where id = p_request for update;
  if v.id is null then raise exception 'leave request not found'; end if;
  if not (public.auth_hr(v.branch_id) or (public.auth_is_me(v.staff_id) and v.status = 'requested')) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v.status in ('declined', 'cancelled') then return p_request; end if;
  perform set_config('henix.deciding', '1', true);
  update public.leave_requests set status = 'cancelled', decided_by = auth.uid(), decided_at = now() where id = p_request;
  perform set_config('henix.deciding', '', true);
  return p_request;
end $$;

-- Check in / out: for yourself, or HR/owner for anyone in their branch.
create or replace function public.check_in(p_staff uuid default null, p_status text default 'present', p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_staff uuid := coalesce(p_staff, public.auth_staff_id()); v_branch uuid; v_id uuid;
begin
  select branch_id into v_branch from public.staff where id = v_staff and is_active;
  if v_branch is null then raise exception 'not allowed' using errcode = '42501'; end if;
  if not (public.auth_is_me(v_staff) or public.auth_hr(v_branch)) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_status not in ('present', 'absent', 'late', 'leave') then raise exception 'unknown status'; end if;
  if public.auth_is_me(v_staff) and not public.auth_hr(v_branch) and p_status not in ('present', 'late') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.attendance (staff_id, branch_id, date, checked_in_at, status, note)
  values (v_staff, v_branch, current_date, case when p_status in ('present', 'late') then now() end, p_status, nullif(trim(coalesce(p_note, '')), ''))
  on conflict (staff_id, date) do update set
    status = case when public.auth_hr(v_branch) then excluded.status else public.attendance.status end,
    note = coalesce(excluded.note, public.attendance.note)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.check_out(p_staff uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_staff uuid := coalesce(p_staff, public.auth_staff_id()); v_branch uuid; v_id uuid;
begin
  select branch_id into v_branch from public.staff where id = v_staff;
  if not (public.auth_is_me(v_staff) or public.auth_hr(v_branch)) then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.attendance set checked_out_at = now()
   where staff_id = v_staff and date = current_date and checked_in_at is not null and checked_out_at is null
  returning id into v_id;
  if v_id is null then raise exception 'not checked in today'; end if;
  return v_id;
end $$;

create or replace function public.record_salary_payment(p_staff uuid, p_from date, p_to date, p_gross bigint,
  p_deductions bigint, p_method public.payment_method, p_paid_on date default current_date, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_branch uuid; v_id uuid;
begin
  select branch_id into v_branch from public.staff where id = p_staff;
  if v_branch is null or not public.auth_hr(v_branch) then raise exception 'not allowed' using errcode = '42501'; end if;
  if public.auth_is_me(p_staff) and public.auth_role() <> 'owner' then
    raise exception 'not allowed: someone else records your own pay' using errcode = '42501';
  end if;
  if p_gross is null or p_gross <= 0 then raise exception 'type the gross pay'; end if;
  if coalesce(p_deductions, 0) < 0 or coalesce(p_deductions, 0) > p_gross then raise exception 'deductions cannot be more than gross'; end if;
  insert into public.salary_payments (staff_id, branch_id, period_from, period_to, gross_minor, deductions_minor, net_minor,
                                      currency, method, paid_on, note)
  values (p_staff, v_branch, p_from, p_to, p_gross, coalesce(p_deductions, 0), p_gross - coalesce(p_deductions, 0),
          (select currency from public.branches where id = v_branch), p_method, coalesce(p_paid_on, current_date),
          nullif(trim(coalesce(p_note, '')), ''))
  returning id into v_id;
  return v_id;
end $$;

revoke execute on function public.request_leave(uuid, date, date, text, uuid), public.decide_leave(uuid, boolean, text),
  public.cancel_leave(uuid), public.check_in(uuid, text, text), public.check_out(uuid),
  public.record_salary_payment(uuid, date, date, bigint, bigint, public.payment_method, date, text) from public, anon;
grant execute on function public.request_leave(uuid, date, date, text, uuid), public.decide_leave(uuid, boolean, text),
  public.cancel_leave(uuid), public.check_in(uuid, text, text), public.check_out(uuid),
  public.record_salary_payment(uuid, date, date, bigint, bigint, public.payment_method, date, text) to authenticated;
revoke execute on function public.hr_branch_of_staff(), public.leave_guard() from public, anon, authenticated;
revoke execute on function public.auth_hr(uuid), public.auth_is_me(uuid), public.leave_days(date, date) from public, anon;
grant execute on function public.auth_hr(uuid), public.auth_is_me(uuid), public.leave_days(date, date) to authenticated;

-- ---------------------------------------------------------------- views
-- Leave balance this year per person and type (approved and requested days counted separately).
create view public.leave_balances with (security_invoker = true) as
select s.id as staff_id, s.branch_id, s.full_name, lt.id as leave_type_id, lt.name as leave_type, lt.days_per_year,
       coalesce(sum(r.days) filter (where r.status = 'approved'), 0) as days_taken,
       coalesce(sum(r.days) filter (where r.status = 'requested'), 0) as days_pending,
       lt.days_per_year - coalesce(sum(r.days) filter (where r.status = 'approved'), 0) as days_left
from public.staff s
join public.leave_types lt on lt.branch_id = s.branch_id and lt.is_active
left join public.leave_requests r on r.staff_id = s.id and r.leave_type_id = lt.id
  and extract(year from r.from_date) = extract(year from current_date)
where s.is_active and (public.auth_is_me(s.id) or public.auth_hr(s.branch_id))
group by s.id, s.branch_id, s.full_name, lt.id, lt.name, lt.days_per_year;

create view public.current_salaries with (security_invoker = true) as
select distinct on (staff_id) staff_id, branch_id, amount_minor, currency, period, valid_from
from public.salaries where valid_from <= current_date
order by staff_id, valid_from desc;

-- Pay cost per branch and month, for the owner's screen and the accountant.
create view public.pay_by_month with (security_invoker = true) as
select branch_id, date_trunc('month', paid_on)::date as month, currency,
       count(*) as payments, sum(gross_minor)::bigint as gross_minor, sum(deductions_minor)::bigint as deductions_minor,
       sum(net_minor)::bigint as net_minor
from public.salary_payments group by branch_id, date_trunc('month', paid_on), currency;

-- ---------------------------------------------------------------- RLS
alter table public.leave_types enable row level security;
alter table public.leave_requests enable row level security;
alter table public.shifts enable row level security;
alter table public.attendance enable row level security;
alter table public.staff_documents enable row level security;
alter table public.salaries enable row level security;
alter table public.salary_payments enable row level security;

-- HR keeps the staff register of their own branch
create policy staff_hr on public.staff for all to authenticated
  using (public.auth_can(array['hr']::public.app_role[], branch_id))
  with check (public.auth_can(array['hr']::public.app_role[], branch_id));

create policy leave_types_read on public.leave_types for select to authenticated using (public.auth_in_branch(branch_id));
create policy leave_types_write on public.leave_types for all to authenticated
  using (public.auth_hr(branch_id)) with check (public.auth_hr(branch_id));

-- own rows, or HR of the branch; writes go through the functions (no insert/update grants below)
create policy leave_requests_read on public.leave_requests for select to authenticated
  using (public.auth_is_me(staff_id) or public.auth_hr(branch_id));
create policy shifts_read on public.shifts for select to authenticated
  using (public.auth_is_me(staff_id) or public.auth_hr(branch_id));
create policy shifts_write on public.shifts for all to authenticated
  using (public.auth_hr(branch_id)) with check (public.auth_hr(branch_id));
create policy attendance_read on public.attendance for select to authenticated
  using (public.auth_is_me(staff_id) or public.auth_hr(branch_id));
create policy attendance_write on public.attendance for all to authenticated
  using (public.auth_hr(branch_id)) with check (public.auth_hr(branch_id));

-- documents and agreed pay: HR and owner only, never the accountant, not even the person
create policy staff_documents_hr on public.staff_documents for all to authenticated
  using (public.auth_hr(branch_id)) with check (public.auth_hr(branch_id));
create policy salaries_read on public.salaries for select to authenticated using (public.auth_hr(branch_id));
create policy salaries_write on public.salaries for insert to authenticated with check (public.auth_hr(branch_id));

-- payments: own payslips, HR, accountant with the payroll tick
create policy salary_payments_read on public.salary_payments for select to authenticated
  using (public.auth_is_me(staff_id) or public.auth_hr(branch_id) or public.auth_accountant_can('payroll', branch_id));

revoke all on public.leave_types, public.leave_requests, public.shifts, public.attendance, public.staff_documents,
  public.salaries, public.salary_payments from anon;
revoke insert, update, delete, truncate on public.leave_requests, public.salary_payments from authenticated;

-- private bucket for staff documents; only the server (after an RLS check) touches it
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('staff-docs', 'staff-docs', false, 10485760)
    on conflict (id) do nothing;
  end if;
end $$;
