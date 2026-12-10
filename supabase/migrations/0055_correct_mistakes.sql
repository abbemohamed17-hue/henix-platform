-- Correct mistakes everywhere (abbe 2026-12-10: "the most important thing is that you can change it").
-- Nothing is hard-deleted. A sent-out sale or a posted stock entry is corrected by undoing it (kept in the
-- history with a reason) and opening a corrected copy that staff fix and post again.
--  1. Order not yet sent out: change the customer and the note.
--  2. Sale already sent out: "Correct this sale" = cancel the invoice (money back, bags back) and open a
--     new order with the same customer, products and prices. Staff change it, confirm and send it again.
--  3. Posted stock entry: "Undo and correct" = undo the entry and open a new draft with the same lines.
--  4. Expenses: a photo of the receipt can be added or replaced (private storage bucket, server only).

-- 1 ---------------------------------------------------------------------------------------------
create or replace function public.edit_order_details(p_order uuid, p_customer uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders;
begin
  select * into v_o from public.orders where id = p_order for update;
  if v_o.id is null then raise exception 'order not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_o.branch_id);
  if v_o.status not in ('new', 'confirmed') then
    raise exception 'this order is already dispatched; use Correct this sale instead' using errcode = 'P0001';
  end if;
  if p_customer is not null and p_customer is distinct from v_o.customer_id then
    if not exists (select 1 from public.customers where id = p_customer and branch_id = v_o.branch_id and is_active) then
      raise exception 'customer not found in this branch' using errcode = 'P0001';
    end if;
    update public.orders set customer_id = p_customer where id = p_order;
    -- another customer has another credit limit: confirm again so the checks run for them
    perform public._reconfirm(p_order);
  end if;
  update public.orders set note = nullif(left(trim(coalesce(p_note, '')), 500), '') where id = p_order;
end $$;
revoke execute on function public.edit_order_details(uuid, uuid, text) from public, anon;
grant execute on function public.edit_order_details(uuid, uuid, text) to authenticated;

-- 2 ---------------------------------------------------------------------------------------------
alter table public.orders add column if not exists corrects_order_id uuid references public.orders(id);
create unique index if not exists orders_one_correction on public.orders (corrects_order_id) where corrects_order_id is not null;

create or replace function public.correct_sale(p_order uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_o public.orders; v_new uuid;
begin
  select * into v_o from public.orders where id = p_order for update;
  if v_o.id is null then raise exception 'order not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_o.branch_id);
  if coalesce(trim(p_reason), '') = '' then raise exception 'write the reason for correcting' using errcode = 'P0001'; end if;
  if v_o.status in ('new', 'confirmed') then
    raise exception 'this order is not sent out yet; change it directly' using errcode = 'P0001';
  end if;
  if v_o.status = 'cancelled' or exists (select 1 from public.invoices i where i.order_id = p_order and public.invoice_is_void(i.id)) then
    raise exception 'this sale is already cancelled' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.orders where corrects_order_id = p_order) then
    raise exception 'this sale was already corrected' using errcode = 'P0001';
  end if;
  -- cancels the invoice, refunds any money and puts the bags back (same rules as Remove order)
  perform public.remove_order(p_order, 'Corrected: ' || trim(p_reason));

  insert into public.orders (branch_id, number, customer_id, channel, currency, sold_by_staff_id, note, created_by, corrects_order_id)
  values (v_o.branch_id, public.next_doc_number(v_o.branch_id, 'ORD'), v_o.customer_id, v_o.channel, v_o.currency,
          v_o.sold_by_staff_id, left('Corrects ' || v_o.number || coalesce('. ' || nullif(trim(v_o.note), ''), ''), 500),
          auth.uid(), p_order)
  returning id into v_new;
  insert into public.order_lines (order_id, branch_id, product_id, bags, unit_price_minor, list_price_minor, currency)
  select v_new, l.branch_id, l.product_id, l.bags, l.unit_price_minor, l.list_price_minor, l.currency
    from public.order_lines l where l.order_id = p_order;
  return v_new;
end $$;
revoke execute on function public.correct_sale(uuid, text) from public, anon;
grant execute on function public.correct_sale(uuid, text) to authenticated;

-- 3 ---------------------------------------------------------------------------------------------
alter table public.receipts add column if not exists corrects_receipt_id uuid references public.receipts(id);
create unique index if not exists receipts_one_correction on public.receipts (corrects_receipt_id) where corrects_receipt_id is not null;

create or replace function public.correct_receipt(p_receipt uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v public.receipts; v_new uuid;
begin
  select * into v from public.receipts where id = p_receipt;
  if v.id is null then raise exception 'receipt not found' using errcode = 'P0001'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'write the reason for correcting' using errcode = 'P0001'; end if;
  -- checks role, status, reason and that no bag is sold yet
  perform public.cancel_receipt(p_receipt, 'Corrected: ' || trim(p_reason));
  insert into public.receipts (branch_id, received_on, from_branch_id, from_location, truck_plate, driver_name,
                               waybill_ref, date_loaded, note, source, status, created_by, corrects_receipt_id)
  values (v.branch_id, v.received_on, v.from_branch_id, v.from_location, v.truck_plate, v.driver_name,
          v.waybill_ref, v.date_loaded, left('Corrects ' || coalesce(v.number, 'entry') || coalesce('. ' || nullif(trim(v.note), ''), ''), 500),
          'manual', 'draft', auth.uid(), p_receipt)
  returning id into v_new;
  insert into public.receipt_lines (receipt_id, branch_id, product_id, bags_expected, bags_received, cost_per_bag_minor, currency, batch_no)
  select v_new, l.branch_id, l.product_id, l.bags_expected, l.bags_received, l.cost_per_bag_minor, l.currency, l.batch_no
    from public.receipt_lines l where l.receipt_id = p_receipt;
  return v_new;
end $$;
revoke execute on function public.correct_receipt(uuid, text) from public, anon;
grant execute on function public.correct_receipt(uuid, text) to authenticated;

-- 4 ---------------------------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('expense-photos', 'expense-photos', false, 5242880)
    on conflict (id) do nothing;
  end if;
end $$;

-- The server stores the file (service key), then saves the key here. The key must be
-- <branch>/<expense id>.<jpg|png|pdf>, so a row can never point at another branch's file.
create or replace function public.set_expense_photo(p_expense uuid, p_path text) returns void
language plpgsql security definer set search_path = public as $$
declare v public.expenses;
begin
  v := public._expense_for_change(p_expense);
  if p_path is not null and p_path !~ ('^' || v.branch_id::text || '/' || v.id::text || '\.(jpg|png|pdf)$') then
    raise exception 'bad photo path' using errcode = 'P0001';
  end if;
  update public.expenses set receipt_photo_path = p_path where id = p_expense;
end $$;
revoke execute on function public.set_expense_photo(uuid, text) from public, anon;
grant execute on function public.set_expense_photo(uuid, text) to authenticated;
