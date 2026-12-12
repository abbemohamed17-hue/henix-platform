-- 0066 Money: mobile money references, cash forecast, customer statement.
--
-- 1. Payment methods for the markets we sell in: EVC Plus, Zaad, eDahab (Somalia) and M-Pesa
--    (Kenya) are added to payment_method. The old values (cash, mobile_money, bank) stay, so
--    every existing row and caller keeps working.
--    A customer payment by EVC Plus, Zaad, eDahab or M-Pesa needs its transaction reference
--    (the code in the SMS). A reference may be used once per branch and method (cash is a free
--    note and is not checked), so the same transfer cannot be typed twice. Reference checks
--    apply to new money in only: refunds and undo rows are left alone, and a payment that was
--    undone frees its reference so it can be typed again correctly. Existing rows are not
--    checked (no unique index that old duplicates could break).
-- 2. Cash forecast for the owner (and an accountant with the reports tick):
--    planned_expenses (date, amount, note; written only through the functions below; owner only),
--    cash_forecast(branch, weeks): money expected in from open invoices by due date and money
--    planned out, per week for the next weeks, with a "late" bucket (0) for overdue money.
-- 3. Customer statement: customer_statement(customer, from, to) for staff who may see the
--    customer's balance, and public_customer_statement(token, from, to) for the customer's own
--    trusted page (service role only, same token rules as public_customer_page). Opening balance,
--    every invoice, correction, cancellation and payment with a running balance, closing balance.
--
-- New enum values are only added here, never used: a new enum value cannot be used in the
-- transaction that adds it. Every check below compares method::text.

alter type public.payment_method add value if not exists 'evc_plus';
alter type public.payment_method add value if not exists 'zaad';
alter type public.payment_method add value if not exists 'edahab';
alter type public.payment_method add value if not exists 'mpesa';

-- 1. Transaction references -----------------------------------------------------------------
create index if not exists customer_payments_reference_idx on public.customer_payments
  (branch_id, method, upper(regexp_replace(reference, '\s', '', 'g')))
  where reference is not null and amount_minor > 0;

create or replace function public.payment_reference_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_key text; v_dup text;
begin
  new.reference := nullif(trim(new.reference), '');
  -- refunds (minus rows) and undo rows carry a reason, not a transaction code
  if new.amount_minor <= 0 or new.reverses_payment_id is not null then return new; end if;
  if new.method::text in ('evc_plus', 'zaad', 'edahab', 'mpesa') and new.reference is null then
    raise exception 'write the transaction reference from the % message', case new.method::text
      when 'evc_plus' then 'EVC Plus' when 'zaad' then 'Zaad' when 'edahab' then 'eDahab' else 'M-Pesa' end
      using errcode = 'P0001';
  end if;
  if new.reference is null or new.method::text = 'cash' then return new; end if;
  v_key := upper(regexp_replace(new.reference, '\s', '', 'g'));
  -- two people typing the same transfer at the same moment: the second one waits and is refused
  perform pg_advisory_xact_lock(hashtextextended('payref:' || new.branch_id || ':' || new.method::text || ':' || v_key, 0));
  select p.number into v_dup from public.customer_payments p
   where p.branch_id = new.branch_id and p.method = new.method
     and p.reference is not null and p.amount_minor > 0
     and upper(regexp_replace(p.reference, '\s', '', 'g')) = v_key
     and p.reverses_payment_id is null
     and not exists (select 1 from public.customer_payments r where r.reverses_payment_id = p.id)
   limit 1;
  if v_dup is not null then
    raise exception 'this transaction reference is already recorded on payment %', v_dup using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke execute on function public.payment_reference_check() from public, anon, authenticated;

drop trigger if exists payment_reference_check on public.customer_payments;
create trigger payment_reference_check before insert on public.customer_payments
  for each row execute function public.payment_reference_check();

-- 2. Planned expenses and the cash forecast ---------------------------------------------------
create table if not exists public.planned_expenses (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  due_on date not null,
  amount_minor bigint not null check (amount_minor > 0 and amount_minor <= 1000000000),
  currency text not null check (currency in ('USD', 'KES')),
  note text not null check (length(trim(note)) between 1 and 200),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by uuid
);
create index if not exists planned_expenses_branch_due_idx on public.planned_expenses (branch_id, due_on)
  where cancelled_at is null;

alter table public.planned_expenses enable row level security;
create policy planned_expenses_read on public.planned_expenses for select to authenticated
  using ((select public.can_report(branch_id)));
revoke all on public.planned_expenses from anon;
revoke insert, update, delete, truncate on public.planned_expenses from authenticated;
grant select on public.planned_expenses to authenticated;

-- a planned expense is never deleted or rewritten; it can only be taken off the plan once
create or replace function public.planned_expense_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'planned expenses cannot be deleted' using errcode = '42501'; end if;
  if old.cancelled_at is not null
     or (to_jsonb(new) - array['cancelled_at', 'cancelled_by']) <> (to_jsonb(old) - array['cancelled_at', 'cancelled_by']) then
    raise exception 'planned expenses cannot be edited' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.planned_expense_guard() from public, anon, authenticated;
create trigger planned_expenses_guard before update or delete on public.planned_expenses
  for each row execute function public.planned_expense_guard();
create trigger audit after insert or update or delete on public.planned_expenses
  for each row execute function public.audit_row();

create or replace function public.add_planned_expense(p_branch uuid, p_due_on date, p_amount_minor bigint, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_currency text;
begin
  perform public.require_role(array['owner']::public.app_role[], p_branch);
  select currency into v_currency from public.branches where id = p_branch;
  if p_due_on is null or p_due_on < current_date - 7 or p_due_on > current_date + 366 then
    raise exception 'the date must be from last week to one year ahead' using errcode = 'P0001';
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 then raise exception 'amount must be more than zero' using errcode = 'P0001'; end if;
  if p_amount_minor > 1000000000 then raise exception 'amount is too large' using errcode = 'P0001'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'write what the money is for' using errcode = 'P0001'; end if;
  if length(trim(p_note)) > 200 then raise exception 'the note is too long' using errcode = 'P0001'; end if;
  insert into public.planned_expenses (branch_id, due_on, amount_minor, currency, note)
  values (p_branch, p_due_on, p_amount_minor, v_currency, trim(p_note))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.cancel_planned_expense(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v public.planned_expenses;
begin
  select * into v from public.planned_expenses where id = p_id for update;
  if v.id is null then raise exception 'planned expense not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner']::public.app_role[], v.branch_id);
  if v.cancelled_at is not null then return; end if;
  update public.planned_expenses set cancelled_at = now(), cancelled_by = auth.uid() where id = p_id;
end $$;

-- bucket 0 = late (due before today), 1..p_weeks = week n starting today + 7*(n-1).
-- Money in = what is still open on invoices that are not cancelled, on their due date.
-- Money out = planned expenses not taken off the plan, on their date.
create or replace function public.cash_forecast(p_branch uuid, p_weeks integer default 8)
returns table (bucket integer, starts_on date, ends_on date, currency text,
               money_in_minor bigint, money_out_minor bigint, invoices integer, planned integer)
language plpgsql stable security definer set search_path = public as $$
declare v_weeks integer := least(greatest(coalesce(p_weeks, 8), 1), 26); v_currency text;
begin
  if not public.can_report(p_branch) then raise exception 'not allowed' using errcode = '42501'; end if;
  select b.currency into v_currency from public.branches b where b.id = p_branch;
  return query
  with buckets as (
    select 0 as bucket, null::date as starts_on, (current_date - 1) as ends_on
    union all
    select n, current_date + 7 * (n - 1), current_date + 7 * n - 1 from generate_series(1, v_weeks) n
  ), open_inv as (
    select i.due_on, (i.total_minor + coalesce(a.s, 0) - coalesce(p.s, 0))::bigint as open_minor
      from public.invoices i
      left join lateral (select sum(x.amount_minor) s from public.invoice_adjustments x where x.invoice_id = i.id) a on true
      left join lateral (select sum(y.amount_minor) s from public.customer_payments y where y.invoice_id = i.id) p on true
     where i.branch_id = p_branch
       and not exists (select 1 from public.invoice_adjustments v where v.invoice_id = i.id and v.kind = 'void')
  ), ins as (
    select case when o.due_on < current_date then 0 else (o.due_on - current_date) / 7 + 1 end as bucket,
           sum(o.open_minor)::bigint as amount, count(*)::int as cnt
      from open_inv o where o.open_minor > 0
     group by 1
  ), outs as (
    select case when e.due_on < current_date then 0 else (e.due_on - current_date) / 7 + 1 end as bucket,
           sum(e.amount_minor)::bigint as amount, count(*)::int as cnt
      from public.planned_expenses e
     where e.branch_id = p_branch and e.cancelled_at is null
     group by 1
  )
  select b.bucket, b.starts_on, b.ends_on, v_currency,
         coalesce(ins.amount, 0)::bigint, coalesce(outs.amount, 0)::bigint,
         coalesce(ins.cnt, 0)::int, coalesce(outs.cnt, 0)::int
    from buckets b
    left join ins on ins.bucket = b.bucket
    left join outs on outs.bucket = b.bucket
   order by b.bucket;
end $$;

revoke execute on function public.add_planned_expense(uuid, date, bigint, text) from public, anon;
revoke execute on function public.cancel_planned_expense(uuid) from public, anon;
revoke execute on function public.cash_forecast(uuid, integer) from public, anon;
grant execute on function public.add_planned_expense(uuid, date, bigint, text) to authenticated;
grant execute on function public.cancel_planned_expense(uuid) to authenticated;
grant execute on function public.cash_forecast(uuid, integer) to authenticated;

-- 3. Customer statement -------------------------------------------------------------------------
-- line 0 = opening balance (everything before p_from), then every entry in the period in date
-- order with the running balance, then the closing line. amount_minor > 0 raises what the
-- customer owes (invoice, correction up, refund), < 0 lowers it (payment, correction down, void).
-- p_public hides staff reasons (corrections, refunds, undo rows): the customer sees what, not why.
create or replace function public._customer_statement(p_customer uuid, p_from date, p_to date, p_public boolean)
returns table (line integer, entry_date date, kind text, number text, detail text, method text, reference text,
               amount_minor bigint, balance_minor bigint, currency text)
language plpgsql stable security definer set search_path = public as $$
declare v_from date := coalesce(p_from, '2000-01-01'::date); v_to date := coalesce(p_to, current_date); v_currency text;
begin
  select b.currency into v_currency from public.customers c join public.branches b on b.id = c.branch_id where c.id = p_customer;
  if v_currency is null then raise exception 'customer not found' using errcode = 'P0001'; end if;
  if v_from > v_to then raise exception 'the start date is after the end date' using errcode = 'P0001'; end if;

  return query
  with e as (
    select i.issued_on as d, 'invoice'::text as k, i.number as n, o.number as det, null::text as m, null::text as r,
           i.total_minor::bigint as amt, 1 as ord, i.created_at as ts
      from public.invoices i left join public.orders o on o.id = i.order_id
     where i.customer_id = p_customer and i.issued_on <= v_to
    union all
    select a.created_at::date, a.kind, a.number,
           case when p_public then i.number else i.number || ': ' || a.reason end,
           null, null, a.amount_minor::bigint, 2, a.created_at
      from public.invoice_adjustments a join public.invoices i on i.id = a.invoice_id
     where i.customer_id = p_customer and a.created_at::date <= v_to
    union all
    select p.paid_on,
           case when p.reverses_payment_id is not null then 'undo' when p.amount_minor < 0 then 'refund' else 'payment' end,
           p.number, inv.number, p.method::text,
           case when p.amount_minor > 0 and p.reverses_payment_id is null then p.reference
                when p_public then null else p.reference end,
           (-p.amount_minor)::bigint, 3, p.created_at
      from public.customer_payments p left join public.invoices inv on inv.id = p.invoice_id
     where p.customer_id = p_customer and p.paid_on <= v_to
  ), op as (
    select coalesce(sum(e.amt), 0)::bigint as v from e where e.d < v_from
  ), per as (
    select e.*, (row_number() over w)::int as rn, sum(e.amt) over w as run
      from e where e.d >= v_from
    window w as (order by e.d, e.ord, e.ts, e.n rows between unbounded preceding and current row)
  )
  select 0, v_from, 'opening'::text, null::text, null::text, null::text, null::text, 0::bigint, op.v, v_currency from op
  union all
  select per.rn, per.d, per.k, per.n, per.det, per.m, per.r, per.amt, (op.v + per.run)::bigint, v_currency from per, op
  union all
  select 2147483647, v_to, 'closing'::text, null::text, null::text, null::text, null::text,
         coalesce((select sum(per.amt) from per), 0)::bigint,
         (op.v + coalesce((select sum(per.amt) from per), 0))::bigint, v_currency from op
  order by 1;
end $$;
revoke execute on function public._customer_statement(uuid, date, date, boolean) from public, anon, authenticated;

create or replace function public.customer_statement(p_customer uuid, p_from date, p_to date)
returns table (line integer, entry_date date, kind text, number text, detail text, method text, reference text,
               amount_minor bigint, balance_minor bigint, currency text)
language plpgsql security definer set search_path = public as $$
declare v_branch uuid;
begin
  select c.branch_id into v_branch from public.customers c where c.id = p_customer;
  if v_branch is null
     or not (public.auth_can(array['owner','sales_clerk']::public.app_role[], v_branch)
             or public.auth_accountant_can('customer_balances', v_branch)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query select * from public._customer_statement(p_customer, p_from, p_to, false);
end $$;
revoke execute on function public.customer_statement(uuid, date, date) from public, anon;
grant execute on function public.customer_statement(uuid, date, date) to authenticated;

-- The customer's own page only: a staff-made (trusted) page that has not expired, an active
-- customer in an active branch. An untrusted (self sign-up) page shows no statement.
create or replace function public.public_customer_statement(p_token text, p_from date, p_to date)
returns table (line integer, entry_date date, kind text, number text, detail text, method text, reference text,
               amount_minor bigint, balance_minor bigint, currency text)
language plpgsql security definer set search_path = public as $$
declare v_customer uuid;
begin
  if p_token is null or length(p_token) < 40 then return; end if;
  select c.id into v_customer
    from public.customer_pages pg
    join public.customers c on c.id = pg.customer_id and c.is_active
    join public.branches b on b.id = c.branch_id and b.is_active
   where pg.token = p_token and pg.trusted and pg.created_at > now() - interval '365 days';
  if v_customer is null then return; end if;
  if p_from is not null and p_to is not null and p_to - p_from > 731 then
    raise exception 'choose at most two years' using errcode = 'P0001';
  end if;
  return query select * from public._customer_statement(v_customer, p_from, p_to, true);
end $$;
revoke execute on function public.public_customer_statement(text, date, date) from public, anon, authenticated;
grant execute on function public.public_customer_statement(text, date, date) to service_role;
