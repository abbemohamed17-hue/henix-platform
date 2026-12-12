-- Review follow-ups to 0039 (Codex on PR 17):
--  * more bags on a confirmed order skipped the stock and credit checks of confirm_order:
--    the order now goes back to "new" and must be confirmed again
--  * bags and price of a line are saved in one call (no half-saved line)
--  * a refund splits over the payment methods that were really used

create or replace function public._reconfirm(p_order uuid) returns void
language sql security definer set search_path = public as $$
  update public.orders set status = 'new', confirmed_at = null where id = p_order and status = 'confirmed';
$$;
revoke execute on function public._reconfirm(uuid) from public, anon, authenticated;

create or replace function public.set_line_bags(p_line uuid, p_bags int) returns void
language plpgsql security definer set search_path = public as $$
declare v_l public.order_lines;
begin
  v_l := public._open_order_line(p_line);
  if p_bags is null or p_bags <= 0 or p_bags > 100000 then raise exception 'bags must be 1 or more' using errcode = 'P0001'; end if;
  update public.order_lines set bags = p_bags where id = p_line;
  if p_bags > v_l.bags then perform public._reconfirm(v_l.order_id); end if;
end $$;

-- One save for a line: bags and price per bag together, or nothing.
create or replace function public.edit_order_line(p_line uuid, p_bags int, p_price_minor bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.set_line_bags(p_line, p_bags);
  perform public.set_line_price(p_line, p_price_minor);
end $$;
revoke execute on function public.edit_order_line(uuid, int, bigint) from public, anon;
grant execute on function public.edit_order_line(uuid, int, bigint) to authenticated;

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
  perform public._reconfirm(p_order);
end $$;

-- Refund over the methods actually paid, newest method first, never more per method than was paid net.
create or replace function public._refund(p_inv public.invoices, p_amount bigint, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v_left bigint := p_amount; v_m record; v_take bigint;
begin
  if p_amount <= 0 then return; end if;
  for v_m in
    select method, sum(amount_minor) as net, max(created_at) filter (where amount_minor > 0) as last_paid
      from public.customer_payments where invoice_id = p_inv.id
     group by method having sum(amount_minor) > 0
     order by last_paid desc
  loop
    exit when v_left <= 0;
    v_take := least(v_left, v_m.net);
    insert into public.customer_payments (branch_id, number, customer_id, invoice_id, amount_minor, currency, method, reference, paid_on)
    values (p_inv.branch_id, public.next_doc_number(p_inv.branch_id, 'PAY'), p_inv.customer_id, p_inv.id, -v_take,
            p_inv.currency, v_m.method, left('Refund: ' || p_reason, 200), current_date);
    v_left := v_left - v_take;
  end loop;
  if v_left > 0 then raise exception 'refund is more than was paid' using errcode = 'P0001'; end if;
end $$;
