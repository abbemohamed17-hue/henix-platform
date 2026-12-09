-- Edit and undo where the rules allow it. Nothing is hard-deleted; every undo keeps a reason
-- and stays in the history (audit_log by trigger, as before).
--  1. Expenses: edit (amount, date, category, text) and cancel with a reason. No delete.
--  2. Payments: undo a wrongly typed payment = a negative payment row pointing at it.
--  3. Stock entry (posted receipt): undo = negative stock moves, only for bags still in stock.
--  4. Counter sale: the customer may pay part now; the rest stays on their balance.

-- 1. Expenses ---------------------------------------------------------------------------
alter table public.expenses
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid,
  add column if not exists cancel_reason text;

drop policy if exists expenses_owner_delete on public.expenses;
drop policy if exists expenses_owner_change on public.expenses;
revoke delete, update on public.expenses from authenticated;

create or replace function public._expense_for_change(p_expense uuid) returns public.expenses
language plpgsql security definer set search_path = public as $$
declare v public.expenses;
begin
  select * into v from public.expenses where id = p_expense for update;
  if v.id is null then raise exception 'expense not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v.branch_id);
  -- a sales clerk changes only the expenses they wrote themselves; the owner changes any
  if public.auth_role() <> 'owner' and v.created_by is distinct from auth.uid() then
    raise exception 'only the owner can change an expense written by someone else' using errcode = '42501';
  end if;
  if v.cancelled_at is not null then raise exception 'this expense is cancelled' using errcode = 'P0001'; end if;
  return v;
end $$;
revoke execute on function public._expense_for_change(uuid) from public, anon, authenticated;

create or replace function public.edit_expense(p_expense uuid, p_spent_on date, p_category text,
  p_description text, p_amount_minor bigint) returns void
language plpgsql security definer set search_path = public as $$
declare v public.expenses;
begin
  v := public._expense_for_change(p_expense);
  if coalesce(trim(p_category), '') = '' then raise exception 'write the category' using errcode = 'P0001'; end if;
  if p_amount_minor is null or p_amount_minor <= 0 then raise exception 'amount must be more than zero' using errcode = 'P0001'; end if;
  if p_amount_minor > 1000000000 then raise exception 'amount is too large' using errcode = 'P0001'; end if;
  if p_spent_on is not null and p_spent_on > current_date + 1 then
    raise exception 'the date is in the future' using errcode = 'P0001';
  end if;
  update public.expenses set spent_on = coalesce(p_spent_on, spent_on), category = trim(p_category),
         description = nullif(trim(p_description), ''), amount_minor = p_amount_minor
   where id = p_expense;
end $$;

create or replace function public.cancel_expense(p_expense uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v public.expenses;
begin
  v := public._expense_for_change(p_expense);
  if coalesce(trim(p_reason), '') = '' then raise exception 'write the reason for cancelling' using errcode = 'P0001'; end if;
  update public.expenses set cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = left(trim(p_reason), 300)
   where id = p_expense;
end $$;

-- a cancelled expense never changes again, and nobody un-cancels it
create or replace function public.expense_cancel_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if old.cancelled_at is not null then raise exception 'this expense is cancelled' using errcode = '42501'; end if;
  return new;
end $$;
revoke execute on function public.expense_cancel_guard() from public, anon, authenticated;
drop trigger if exists expenses_cancel_guard on public.expenses;
create trigger expenses_cancel_guard before update on public.expenses
  for each row execute function public.expense_cancel_guard();

-- reports leave cancelled expenses out
create or replace view public.expenses_by_category as
select branch_id, date_trunc('month', spent_on)::date as month, currency, category,
       count(*)::int as entries, sum(amount_minor)::bigint as total_minor
from public.expenses
where public.can_report(branch_id) and cancelled_at is null
group by 1, 2, 3, 4;

create or replace view public.expenses_by_day as
select branch_id, spent_on as day, currency, category,
       count(*)::int as entries, sum(amount_minor)::bigint as total_minor
from public.expenses
where public.can_report(branch_id) and cancelled_at is null
group by 1, 2, 3, 4;

-- 2. Payments ---------------------------------------------------------------------------
alter table public.customer_payments add column if not exists reverses_payment_id uuid unique
  references public.customer_payments(id);

create or replace function public.undo_payment(p_payment uuid, p_reason text) returns text
language plpgsql security definer set search_path = public as $$
declare v public.customer_payments; v_no text; v_inv public.invoices; v_paid bigint;
begin
  select * into v from public.customer_payments where id = p_payment for update;
  if v.id is null then raise exception 'payment not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v.branch_id);
  if v.amount_minor <= 0 then raise exception 'only a payment can be undone, not a refund' using errcode = 'P0001'; end if;
  if exists (select 1 from public.customer_payments where reverses_payment_id = p_payment) then
    raise exception 'this payment is already undone' using errcode = 'P0001';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'write the reason for undoing' using errcode = 'P0001'; end if;
  if v.invoice_id is not null then
    select * into v_inv from public.invoices where id = v.invoice_id for update;
    -- a cancelled or corrected invoice may already have refunded this money
    select coalesce(sum(amount_minor), 0) into v_paid from public.customer_payments where invoice_id = v.invoice_id;
    if v_paid < v.amount_minor then
      raise exception 'this money was already given back on the invoice' using errcode = 'P0001';
    end if;
  end if;
  v_no := public.next_doc_number(v.branch_id, 'PAY');
  insert into public.customer_payments (branch_id, number, customer_id, invoice_id, amount_minor, currency, method,
                                        reference, paid_on, reverses_payment_id)
  values (v.branch_id, v_no, v.customer_id, v.invoice_id, -v.amount_minor, v.currency, v.method,
          left('Undo ' || v.number || ': ' || trim(p_reason), 200), current_date, p_payment);
  if v_inv.id is not null and v_paid - v.amount_minor < public.invoice_total(v_inv.id) then
    update public.orders set status = case when delivered_at is not null then 'delivered'::public.order_status
                                           else 'loaded'::public.order_status end
     where id = v_inv.order_id and status = 'paid';
  end if;
  return v_no;
end $$;

-- 3. Stock entry ------------------------------------------------------------------------
alter table public.receipts
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid,
  add column if not exists cancel_reason text;

-- a posted receipt changes only one way: cancelled by cancel_receipt (runs as the owner role)
create or replace function public.receipt_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and old.status = 'posted' and new.status = 'cancelled'
     and current_user not in ('authenticated', 'anon')
     and (to_jsonb(old) - array['status','cancelled_at','cancelled_by','cancel_reason'])
       = (to_jsonb(new) - array['status','cancelled_at','cancelled_by','cancel_reason']) then
    return new;
  end if;
  if tg_op in ('UPDATE', 'DELETE') and old.status in ('posted', 'cancelled') then
    raise exception 'receipt is posted and cannot change' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if current_user in ('authenticated', 'anon')
     and (new.status in ('posted', 'cancelled') or new.posted_at is not null or new.posted_by is not null) then
    raise exception 'a receipt is posted only with the Post button' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function public.cancel_receipt(p_receipt uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v public.receipts; v_short text;
begin
  select * into v from public.receipts where id = p_receipt for update;
  if v.id is null then raise exception 'receipt not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','storekeeper']::public.app_role[], v.branch_id);
  if v.status = 'cancelled' then raise exception 'this stock entry is already undone' using errcode = 'P0001'; end if;
  if v.status <> 'posted' then raise exception 'only a posted stock entry can be undone' using errcode = 'P0001'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'write the reason for undoing' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('stock:' || v.branch_id::text));

  -- every bag of this entry must still be in its lot: sold or moved bags cannot be taken back
  select string_agg(p.name, ', ') into v_short
  from public.stock_moves m
  join public.products p on p.id = m.product_id
  where m.ref_table = 'receipts' and m.ref_id = p_receipt and m.reason = 'receipt'
    and (select coalesce(sum(x.qty_bags), 0) from public.stock_moves x where x.lot_id = m.lot_id) < m.qty_bags;
  if v_short is not null then
    raise exception 'some bags of this entry are already sold or moved: %', v_short using errcode = 'P0001';
  end if;

  insert into public.stock_moves (branch_id, product_id, lot_id, qty_bags, reason, ref_table, ref_id)
  select m.branch_id, m.product_id, m.lot_id, -m.qty_bags, 'undo', 'receipts', p_receipt
  from public.stock_moves m
  where m.ref_table = 'receipts' and m.ref_id = p_receipt and m.reason = 'receipt';

  update public.receipts set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(),
         cancel_reason = left(trim(p_reason), 300)
   where id = p_receipt;
end $$;

-- the day overview: cancelled expenses and undone stock entries no longer count
create or replace view public.daily_overview as
with days as (
  select branch_id, received_on as day from public.receipts where status = 'posted'
  union select branch_id, issued_on from public.invoices
  union select branch_id, paid_on from public.customer_payments
  union select branch_id, spent_on from public.expenses where cancelled_at is null)
select d.branch_id, d.day, b.currency,
  coalesce((select sum(m.qty_bags) from public.stock_moves m join public.receipts r on r.id = m.ref_id
            where m.reason = 'receipt' and r.status = 'posted' and r.branch_id = d.branch_id and r.received_on = d.day), 0)::int as received_bags,
  coalesce((select sum(dl.bags) from public.dispatch_lines dl join public.invoices i on i.dispatch_id = dl.dispatch_id
            where i.branch_id = d.branch_id and i.issued_on = d.day and not public.invoice_is_void(i.id)), 0)::int as sold_bags,
  coalesce((select sum(public.invoice_total(id)) from public.invoices where branch_id = d.branch_id and issued_on = d.day), 0)::bigint as sales_minor,
  coalesce((select sum(amount_minor) from public.customer_payments where branch_id = d.branch_id and paid_on = d.day), 0)::bigint as payments_minor,
  coalesce((select sum(amount_minor) from public.expenses where branch_id = d.branch_id and spent_on = d.day and cancelled_at is null), 0)::bigint as expenses_minor
from (select distinct branch_id, day from days) d
join public.branches b on b.id = d.branch_id
where public.can_report(d.branch_id);

-- 4. Counter sale with part payment -----------------------------------------------------
-- p_paid_minor null = pays everything (as before). A named customer may pay part now; the
-- rest goes on their balance (credit limit checked on that rest). A walk-in pays in full.
create or replace function public._counter_sale(p_branch uuid, p_lines jsonb, p_customer uuid,
  p_method public.payment_method, p_reference text, p_paid_minor bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_customer uuid; v_order uuid; v_dispatch uuid; v_invoice public.invoices; v_payment uuid;
  v_short text; v_total bigint; v_pay bigint;
begin
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], p_branch);
  if p_paid_minor is not null and p_paid_minor < 0 then raise exception 'the amount paid cannot be below zero' using errcode = 'P0001'; end if;
  if p_customer is null then
    if p_method is null then raise exception 'a walk-in customer cannot buy on credit'; end if;
    v_customer := public.walk_in_customer(p_branch);
  else
    v_customer := p_customer;
  end if;

  perform pg_advisory_xact_lock(hashtext('stock:' || p_branch::text));
  v_order := public._create_order(p_branch, v_customer, 'counter', p_lines, null, public.auth_staff_id(), auth.uid());

  select string_agg(p.name, ', ') into v_short
  from public.order_lines ol join public.products p on p.id = ol.product_id
  left join public.stock_available sa on sa.branch_id = p_branch and sa.product_id = ol.product_id
  where ol.order_id = v_order and coalesce(sa.available_bags, 0) < ol.bags;
  if v_short is not null then raise exception 'not enough stock: %', v_short using errcode = 'P0001'; end if;

  v_total := public.order_total(v_order);
  v_pay := case when p_method is null then 0 else least(coalesce(p_paid_minor, v_total), v_total) end;
  if v_pay < v_total then
    if p_customer is null then
      raise exception 'a walk-in customer pays everything; choose the customer to sell with part payment' using errcode = 'P0001';
    end if;
    perform public._check_credit(v_customer, v_total - v_pay);
  end if;

  update public.orders set status = 'confirmed', confirmed_at = now() where id = v_order;
  v_dispatch := public._dispatch(v_order, null, null, null, null);
  update public.orders set status = 'delivered', delivered_at = now() where id = v_order;
  select * into v_invoice from public.invoices where dispatch_id = v_dispatch;

  if v_pay > 0 then
    v_payment := public._record_payment(p_branch, v_customer, v_invoice.id, v_pay, p_method, p_reference, current_date);
  end if;

  return jsonb_build_object('order_id', v_order, 'dispatch_id', v_dispatch, 'invoice_id', v_invoice.id,
                            'payment_id', v_payment, 'total_minor', v_invoice.total_minor,
                            'paid_minor', v_pay, 'invoice_number', v_invoice.number);
end $$;
revoke execute on function public._counter_sale(uuid, jsonb, uuid, public.payment_method, text, bigint)
  from public, anon, authenticated;

-- the old entry point keeps its behaviour (pays everything)
create or replace function public.post_counter_sale(p_branch uuid, p_lines jsonb, p_customer uuid default null,
  p_method public.payment_method default 'cash', p_reference text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  return public._counter_sale(p_branch, p_lines, p_customer, p_method, p_reference, null);
end $$;

-- the app's entry point: once per request key, with the amount paid now
create or replace function public.post_counter_sale(p_branch uuid, p_lines jsonb, p_customer uuid,
  p_method public.payment_method, p_reference text, p_request uuid, p_paid_minor bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if p_request is not null then
    v := public._claim_request(p_request, 'counter_sale');
    if v is not null then return v; end if;
  end if;
  v := public._counter_sale(p_branch, p_lines, p_customer, p_method, p_reference, p_paid_minor);
  if p_request is not null then perform public._finish_request(p_request, v); end if;
  return v;
end $$;

revoke execute on function public.edit_expense(uuid, date, text, text, bigint) from public, anon;
revoke execute on function public.cancel_expense(uuid, text) from public, anon;
revoke execute on function public.undo_payment(uuid, text) from public, anon;
revoke execute on function public.cancel_receipt(uuid, text) from public, anon;
revoke execute on function public.post_counter_sale(uuid, jsonb, uuid, public.payment_method, text, uuid, bigint) from public, anon;
grant execute on function public.edit_expense(uuid, date, text, text, bigint) to authenticated;
grant execute on function public.cancel_expense(uuid, text) to authenticated;
grant execute on function public.undo_payment(uuid, text) to authenticated;
grant execute on function public.cancel_receipt(uuid, text) to authenticated;
grant execute on function public.post_counter_sale(uuid, jsonb, uuid, public.payment_method, text, uuid, bigint) to authenticated;
