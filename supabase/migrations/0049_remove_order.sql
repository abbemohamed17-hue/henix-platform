-- One button to take away a wrong order (abbe 2026-12-09: "man ska kunna ta bort fel order").
-- Works in every status, so staff no longer have to find the invoice first:
--  * not sent out yet (new, confirmed): the order is cancelled
--  * sent out (loaded, delivered, paid): the invoice is cancelled, any money is refunded and the bags
--    go back to stock (void_invoice), which also marks the order cancelled
-- A cancelled order leaves the open order list, the reports and the money totals.
-- Nothing is deleted: stock moves, invoices and payments stay append-only and audited (rules 1 and 8).
create or replace function public.remove_order(p_order uuid, p_reason text) returns text
language plpgsql security definer set search_path = public as $$
declare v_o public.orders; v_inv uuid;
begin
  select * into v_o from public.orders where id = p_order for update;
  if v_o.id is null then raise exception 'order not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_o.branch_id);
  if v_o.status = 'cancelled' then raise exception 'this order is already cancelled' using errcode = 'P0001'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'write the reason for cancelling' using errcode = 'P0001'; end if;
  if v_o.status in ('new', 'confirmed') then
    update public.orders set status = 'cancelled', cancelled_at = now() where id = p_order;
    return v_o.number;
  end if;
  select i.id into v_inv from public.invoices i where i.order_id = p_order order by i.created_at desc limit 1;
  if v_inv is null then raise exception 'this order has no invoice to cancel' using errcode = 'P0001'; end if;
  return public.void_invoice(v_inv, trim(p_reason), true);
end $$;
revoke execute on function public.remove_order(uuid, text) from public, anon;
grant execute on function public.remove_order(uuid, text) to authenticated;
