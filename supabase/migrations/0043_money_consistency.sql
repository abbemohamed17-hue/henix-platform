-- 0043 money consistency (fix agent f3)
--  1. Sales reports include invoice corrections, so every sales total equals the sum of invoice_total().
--  2. The credit check uses the same balance as customer_balances (voids and corrections count).
--  3. correct_invoice re-derives the order status (paid / not paid) like a payment does.
--  4. A hard maximum for one payment (1e9 minor = 10,000,000.00). Normal overpayment is still allowed.
--  5. expenses_by_day: expenses per day, so the expenses report can follow the day range.

-- 1. sales_lines: one row per invoiced order line (unchanged) PLUS one row per correction adjustment.
--    The correction row has the invoice's day, channel and staff, product_id null, product_name
--    'Correction', 0 bags and the adjustment amount (negative when the invoice went down).
--    sales_by_product therefore shows one "Correction" line next to the real products and every
--    report total (by day, product, staff, channel) equals the sum of invoice_total() for the same days.
--    A cancelled invoice is left out completely (its effective total is 0), as before.
--    The WHERE clause is the same as before: can_report(i.branch_id) and not invoice_is_void(i.id).
create or replace view public.sales_lines as
select i.branch_id, i.issued_on as day, i.currency, o.id as order_id, o.number as order_number,
       o.channel, o.sold_by_staff_id, s.staff_no, s.full_name as staff_name,
       ol.product_id, p.name as product_name, p.bag_size_kg,
       ol.bags, (ol.bags::bigint * ol.unit_price_minor) as amount_minor
from public.invoices i
join public.orders o on o.id = i.order_id
join public.order_lines ol on ol.order_id = o.id
join public.products p on p.id = ol.product_id
join public.staff s on s.id = o.sold_by_staff_id
where public.can_report(i.branch_id) and not public.invoice_is_void(i.id)
union all
select i.branch_id, i.issued_on, i.currency, o.id, o.number,
       o.channel, o.sold_by_staff_id, s.staff_no, s.full_name,
       null::uuid, 'Correction'::text, null::numeric(6,2),
       0, a.amount_minor
from public.invoices i
join public.invoice_adjustments a on a.invoice_id = i.id and a.kind = 'correction'
join public.orders o on o.id = i.order_id
join public.staff s on s.id = o.sold_by_staff_id
where public.can_report(i.branch_id) and not public.invoice_is_void(i.id);

-- 2. Credit check = customer_balances (invoice totals incl. adjustments, minus payments).
create or replace function public._check_credit(p_customer uuid, p_amount bigint) returns void
language plpgsql security definer set search_path = public as $$
declare v_limit bigint; v_open bigint;
begin
  select credit_limit_minor into v_limit from public.customers where id = p_customer;
  if v_limit is null then return; end if;
  select coalesce((select sum(inv.total_minor + coalesce(adj.s, 0))
                     from public.invoices inv
                     left join lateral (select sum(a.amount_minor) s from public.invoice_adjustments a where a.invoice_id = inv.id) adj on true
                    where inv.customer_id = p_customer), 0)
       - coalesce((select sum(amount_minor) from public.customer_payments where customer_id = p_customer), 0)
    into v_open;
  if v_open + p_amount > v_limit then
    raise exception 'credit limit reached for this customer' using errcode = 'P0001';
  end if;
end $$;
revoke execute on function public._check_credit(uuid, bigint) from public, anon, authenticated;

-- 3. correct_invoice: same as 0039, plus the order status follows paid vs total.
create or replace function public.correct_invoice(p_invoice uuid, p_new_total_minor bigint, p_reason text)
returns text language plpgsql security definer set search_path = public as $$
declare v_inv public.invoices; v_total bigint; v_paid bigint; v_no text;
begin
  select * into v_inv from public.invoices where id = p_invoice for update;
  if v_inv.id is null then raise exception 'invoice not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_inv.branch_id);
  if public.invoice_is_void(p_invoice) then raise exception 'this invoice is cancelled' using errcode = 'P0001'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'write the reason for the correction' using errcode = 'P0001'; end if;
  if p_new_total_minor is null or p_new_total_minor < 0 then raise exception 'the new total must be 0 or more' using errcode = 'P0001'; end if;
  v_total := public.invoice_total(p_invoice);
  if p_new_total_minor = v_total then raise exception 'the new total is the same as now' using errcode = 'P0001'; end if;
  select coalesce(sum(amount_minor), 0) into v_paid from public.customer_payments where invoice_id = p_invoice;
  perform public._refund(v_inv, v_paid - p_new_total_minor, trim(p_reason));
  v_no := v_inv.number || '-C' || (select count(*) + 1 from public.invoice_adjustments where invoice_id = p_invoice);
  insert into public.invoice_adjustments (branch_id, invoice_id, number, kind, amount_minor, currency, reason)
  values (v_inv.branch_id, p_invoice, v_no, 'correction', p_new_total_minor - v_total, v_inv.currency, trim(p_reason));
  select coalesce(sum(amount_minor), 0) into v_paid from public.customer_payments where invoice_id = p_invoice;
  if v_paid >= p_new_total_minor then
    update public.orders set status = 'paid' where id = v_inv.order_id and status in ('loaded', 'delivered');
  else
    update public.orders set status = case when delivered_at is not null then 'delivered'::public.order_status else 'loaded'::public.order_status end
     where id = v_inv.order_id and status = 'paid';
  end if;
  return v_no;
end $$;
revoke execute on function public.correct_invoice(uuid, bigint, text) from public, anon;
grant execute on function public.correct_invoice(uuid, bigint, text) to authenticated;

-- 4. _record_payment: same as 0035 plus a hard maximum of 1e9 minor per payment.
create or replace function public._record_payment(p_branch uuid, p_customer uuid, p_invoice uuid, p_amount bigint,
  p_method public.payment_method, p_reference text, p_paid_on date) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_currency text; v_inv public.invoices;
begin
  select currency into v_currency from public.branches where id = p_branch;
  if not exists (select 1 from public.customers where id = p_customer and branch_id = p_branch) then
    raise exception 'customer not found in this branch';
  end if;
  if p_amount is null or p_amount <= 0 then raise exception 'amount must be more than zero'; end if;
  if p_amount > 1000000000 then raise exception 'amount is too large' using errcode = 'P0001'; end if;
  if p_paid_on is not null and p_paid_on > current_date + 1 then
    raise exception 'the payment date is in the future' using errcode = 'P0001';
  end if;
  if p_invoice is not null then
    select * into v_inv from public.invoices where id = p_invoice;
    if v_inv.customer_id <> p_customer then raise exception 'invoice belongs to another customer'; end if;
    if public.invoice_is_void(p_invoice) then
      raise exception 'this invoice is cancelled' using errcode = 'P0001';
    end if;
  end if;

  insert into public.customer_payments (branch_id, number, customer_id, invoice_id, amount_minor, currency,
                                        method, reference, paid_on)
  values (p_branch, public.next_doc_number(p_branch, 'PAY'), p_customer, p_invoice, p_amount, v_currency,
          p_method, nullif(left(trim(p_reference), 200), ''), coalesce(p_paid_on, current_date))
  returning id into v_id;

  if p_invoice is not null and (select coalesce(sum(amount_minor), 0) from public.customer_payments
                                where invoice_id = p_invoice) >= public.invoice_total(p_invoice) then
    update public.orders set status = 'paid'
     where id = v_inv.order_id and status in ('loaded', 'delivered');
  end if;
  return v_id;
end $$;
revoke execute on function public._record_payment(uuid, uuid, uuid, bigint, public.payment_method, text, date)
  from public, anon, authenticated;

-- 5. Expenses per day for the expenses report (same access as expenses_by_category).
create or replace view public.expenses_by_day as
select branch_id, spent_on as day, currency, category,
       count(*)::int as entries, sum(amount_minor)::bigint as total_minor
from public.expenses
where public.can_report(branch_id)
group by 1, 2, 3, 4;
revoke all on public.expenses_by_day from anon;
grant select on public.expenses_by_day to authenticated, service_role;
