-- A private status link for an order that did not come from a link (WhatsApp/phone or
-- counter), so "Send confirmation on WhatsApp" can always include where to follow it.
create or replace function public.order_status_link(p_order uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_o public.orders; v_token text;
begin
  select * into v_o from public.orders where id = p_order;
  if v_o.id is null then raise exception 'order not found'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_o.branch_id);
  select token into v_token from public.order_links
   where order_id = p_order and revoked_at is null and expires_at > now();
  if v_token is not null then return v_token; end if;
  -- an expired link for this order: renew it rather than make a second row
  update public.order_links set expires_at = now() + interval '30 days', revoked_at = null
   where order_id = p_order returning token into v_token;
  if v_token is not null then return v_token; end if;
  insert into public.order_links (branch_id, created_by_staff_id, customer_id, order_id, expires_at)
  values (v_o.branch_id, v_o.sold_by_staff_id, v_o.customer_id, p_order, now() + interval '30 days')
  returning token into v_token;
  return v_token;
end $$;
