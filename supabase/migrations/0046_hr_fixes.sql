-- HR fixes: document path can be set once, salary currency/branch follow the staff member,
-- pay amounts are capped, a shift cannot end before it starts.

-- 1. A staff document's file path may be set once (NULL -> value) and never changed afterwards.
--    (The upload creates the row first and the file second, so the path always starts as NULL.)
create or replace function public.staff_document_path_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if old.storage_path is not null and new.storage_path is distinct from old.storage_path then
    raise exception 'the file of a document cannot be changed' using errcode = '42501';
  end if;
  return new;
end $$;

-- 2. Salary rows: branch = the staff member's branch, currency = that branch's currency.
create or replace function public.hr_money_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_branch uuid; v_cur text;
begin
  select branch_id into v_branch from public.staff where id = new.staff_id;
  if new.branch_id is distinct from v_branch then
    raise exception 'the branch must be the staff member''s branch';
  end if;
  select currency into v_cur from public.branches where id = v_branch;
  if new.currency is distinct from v_cur then
    raise exception 'the currency must be the branch currency (%)', v_cur;
  end if;
  return new;
end $$;
revoke execute on function public.hr_money_guard() from public, anon, authenticated;
do $$
declare t text;
begin
  foreach t in array array['salaries', 'salary_payments'] loop
    execute format('drop trigger if exists zz_currency_branch_guard on public.%I', t);
    execute format('create trigger zz_currency_branch_guard before insert on public.%I
      for each row execute function public.hr_money_guard()', t);
  end loop;
end $$;

-- 3. Pay amounts are capped; a payment date cannot be more than one day ahead.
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
  if p_gross > 1000000000 or coalesce(p_deductions, 0) > 1000000000 then raise exception 'the amount is too large'; end if;
  if coalesce(p_deductions, 0) < 0 or coalesce(p_deductions, 0) > p_gross then raise exception 'deductions cannot be more than gross'; end if;
  if coalesce(p_paid_on, current_date) > current_date + 1 then raise exception 'the payment date cannot be in the future'; end if;
  insert into public.salary_payments (staff_id, branch_id, period_from, period_to, gross_minor, deductions_minor, net_minor,
                                      currency, method, paid_on, note)
  values (p_staff, v_branch, p_from, p_to, p_gross, coalesce(p_deductions, 0), p_gross - coalesce(p_deductions, 0),
          (select currency from public.branches where id = v_branch), p_method, coalesce(p_paid_on, current_date),
          nullif(trim(coalesce(p_note, '')), ''))
  returning id into v_id;
  return v_id;
end $$;

-- agreed salary: same cap
do $$ begin
  alter table public.salaries add constraint salaries_amount_cap check (amount_minor <= 1000000000) not valid;
exception when duplicate_object then null; end $$;

-- 4. A shift ends after it starts (existing rows are not re-checked).
do $$ begin
  alter table public.shifts add constraint shifts_end_after_start check (ends_at > starts_at) not valid;
exception when duplicate_object then null; end $$;
