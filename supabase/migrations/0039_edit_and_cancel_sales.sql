-- Make mistakes easy to fix without deleting history (abbe 2026-12-08, chose "cancel, not delete"):
--  * cancel a paid sale: the money goes back as a refund row (negative payment), bags back to stock
--  * lower an invoice below what was paid: the difference is refunded
--  * change an order before it is dispatched: bags per line, remove a line, add a product
-- Every change is a new row or an audited update; nothing in stock_moves, payments or invoices is deleted.

-- 1. A refund is a customer_payments row with a negative amount, so every total (invoice paid,
--    customer balance, cash in) nets it out by itself. Normal payments must still be positive.
alter table public.customer_payments drop constraint if exists customer_payments_amount_minor_check;
alter table public.customer_payments add constraint customer_payments_amount_not_zero check (amount_minor <> 0);

create or replace function public._refund(p_inv public.invoices, p_amount bigint, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v_method public.payment_method;
begin
  if p_amount <= 0 then return; end if;
  select method into v_method from public.customer_payments
   where invoice_id = p_inv.id and amount_minor > 0 order by created_at desc limit 1;
  insert into public.customer_payments (branch_id, number, customer_id, invoice_id, amount_minor, currency, method, reference, paid_on)
  values (p_inv.branch_id, public.next_doc_number(p_inv.branch_id, 'PAY'), p_inv.customer_id, p_inv.id, -p_amount,
          p_inv.currency, coalesce(v_method, 'cash'), left('Refund: ' || p_reason, 200), current_date);
end $$;
revoke execute on function public._refund(public.invoices, bigint, text) from public, anon, authenticated;

-- 2. Cancel an invoice, also when it was paid: refund first, then the void adjustment and stock back.
create or replace function public.void_invoice(p_invoice uuid, p_reason text, p_return_stock boolean)
returns text language plpgsql security definer set search_path = public as $$
declare v_inv public.invoices; v_paid bigint; v_no text; v_adj uuid;
begin
  select * into v_inv from public.invoices where id = p_invoice for update;
  if v_inv.id is null then raise exception 'invoice not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_inv.branch_id);
  if public.invoice_is_void(p_invoice) then raise exception 'this invoice is already cancelled' using errcode = 'P0001'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'write the reason for cancelling' using errcode = 'P0001'; end if;
  select coalesce(sum(amount_minor), 0) into v_paid from public.customer_payments where invoice_id = p_invoice;
  perform public._refund(v_inv, v_paid, trim(p_reason));
  v_no := v_inv.number || '-C' || (select count(*) + 1 from public.invoice_adjustments where invoice_id = p_invoice);
  insert into public.invoice_adjustments (branch_id, invoice_id, number, kind, amount_minor, currency, reason, stock_returned)
  values (v_inv.branch_id, p_invoice, v_no, 'void', -public.invoice_total(p_invoice), v_inv.currency, trim(p_reason), coalesce(p_return_stock, false))
  returning id into v_adj;
  if coalesce(p_return_stock, false) then
    insert into public.stock_moves (branch_id, product_id, lot_id, qty_bags, reason, ref_table, ref_id)
    select dl.branch_id, ol.product_id, dl.lot_id, dl.bags, 'return', 'invoice_adjustments', v_adj
    from public.dispatch_lines dl join public.order_lines ol on ol.id = dl.order_line_id
    where dl.dispatch_id = v_inv.dispatch_id;
  end if;
  update public.orders set status = 'cancelled', cancelled_at = coalesce(cancelled_at, now()) where id = v_inv.order_id;
  return v_no;
end $$;

-- 3. Correct the total (discount after the sale). Below what was paid: the difference is refunded.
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
  return v_no;
end $$;

-- 4. Change an order before it is dispatched.
create or replace function public._open_order_line(p_line uuid) returns public.order_lines
language plpgsql security definer set search_path = public as $$
declare v_l public.order_lines; v_status public.order_status;
begin
  select * into v_l from public.order_lines where id = p_line for update;
  if v_l.id is null then raise exception 'order line not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_l.branch_id);
  select status into v_status from public.orders where id = v_l.order_id for update;
  if v_status not in ('new', 'confirmed') then
    raise exception 'this order is already dispatched; cancel the invoice instead' using errcode = 'P0001';
  end if;
  return v_l;
end $$;
revoke execute on function public._open_order_line(uuid) from public, anon, authenticated;

create or replace function public.set_line_bags(p_line uuid, p_bags int) returns void
language plpgsql security definer set search_path = public as $$
declare v_l public.order_lines;
begin
  v_l := public._open_order_line(p_line);
  if p_bags is null or p_bags <= 0 or p_bags > 100000 then raise exception 'bags must be 1 or more' using errcode = 'P0001'; end if;
  update public.order_lines set bags = p_bags where id = p_line;
end $$;

create or replace function public.remove_order_line(p_line uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_l public.order_lines;
begin
  v_l := public._open_order_line(p_line);
  if (select count(*) from public.order_lines where order_id = v_l.order_id) <= 1 then
    raise exception 'this is the last product; cancel the order instead' using errcode = 'P0001';
  end if;
  delete from public.order_lines where id = p_line;
end $$;

create or replace function public.add_order_line(p_order uuid, p_product uuid, p_bags int) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders; v_price record;
begin
  select * into v_o from public.orders where id = p_order for update;
  if v_o.id is null then raise exception 'order not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_o.branch_id);
  if v_o.status not in ('new', 'confirmed') then
    raise exception 'this order is already dispatched; cancel the invoice instead' using errcode = 'P0001';
  end if;
  if p_bags is null or p_bags <= 0 or p_bags > 100000 then raise exception 'bags must be 1 or more' using errcode = 'P0001'; end if;
  select cp.price_minor, cp.currency into v_price from public.current_prices cp
    join public.products p on p.id = cp.product_id and p.is_active
   where cp.product_id = p_product and cp.branch_id = v_o.branch_id;
  if v_price.price_minor is null then raise exception 'product has no price in this branch' using errcode = 'P0001'; end if;
  insert into public.order_lines (order_id, branch_id, product_id, bags, unit_price_minor, list_price_minor, currency)
  values (p_order, v_o.branch_id, p_product, p_bags, v_price.price_minor, v_price.price_minor, v_price.currency)
  on conflict (order_id, product_id) do update set bags = public.order_lines.bags + excluded.bags;
end $$;

revoke execute on function public.set_line_bags(uuid, int), public.remove_order_line(uuid),
  public.add_order_line(uuid, uuid, int) from public, anon;
grant execute on function public.set_line_bags(uuid, int), public.remove_order_line(uuid),
  public.add_order_line(uuid, uuid, int) to authenticated;
