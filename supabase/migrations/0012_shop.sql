-- Public web shop per sales branch (/shop/mog). Anyone can browse prices and order.
-- An order from the shop goes through the same path as an order link: a one-time link is
-- made for the shop visit and used at once, so the order lands in Orders with channel 'link'
-- and the customer can follow it on /o/<token>. Never shows stock quantities or costs.

-- Products for sale in a branch: name, size, price, and only in/low/out for stock.
create or replace function public._shop_products(p_branch uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', sa.product_id, 'name', sa.name, 'name_so', sa.name_so, 'bag_size_kg', sa.bag_size_kg,
      'price_minor', cp.price_minor, 'currency', cp.currency,
      'stock', case when sa.available_bags <= 0 then 'out'
                    when sa.available_bags <= sa.reorder_level_bags then 'low' else 'in' end)
      order by sa.name), '[]'::jsonb)
  from (select s.product_id, s.name, s.name_so, s.bag_size_kg, s.reorder_level_bags,
               s.bags - coalesce((select sum(ol.bags) from public.order_lines ol join public.orders o on o.id = ol.order_id
                                   where o.branch_id = p_branch and ol.product_id = s.product_id and o.status = 'confirmed'
                                     and not exists (select 1 from public.dispatches d where d.order_id = o.id)), 0) as available_bags
        from (select p.id as product_id, p.name, p.name_so, p.bag_size_kg,
                     coalesce(pbs.reorder_level_bags, 0) as reorder_level_bags,
                     coalesce((select sum(m.qty_bags) from public.stock_moves m
                               where m.branch_id = p_branch and m.product_id = p.id), 0) as bags
              from public.products p
              left join public.product_branch_settings pbs on pbs.product_id = p.id and pbs.branch_id = p_branch
              where p.is_active and coalesce(pbs.is_sold_here, true)) s) sa
  join public.current_prices cp on cp.product_id = sa.product_id and cp.branch_id = p_branch
$$;
revoke execute on function public._shop_products(uuid) from public, anon, authenticated;

create or replace function public.public_shop(p_code text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('code', b.code, 'name', b.name, 'currency', b.currency,
                            'whatsapp', b.whatsapp_number, 'products', public._shop_products(b.id))
  from public.branches b
  where b.code = upper(coalesce(p_code, '')) and b.is_active and b.kind = 'sales'
$$;
revoke execute on function public.public_shop(text) from public, anon, authenticated;
grant execute on function public.public_shop(text) to service_role;

-- Place a shop order. p_ref is a staff number (EMP-0003) from a shared link, so the
-- staff member who shared gets the sale; otherwise the branch's first active seller.
create or replace function public.public_shop_order(p_code text, p_ref text, p_name text, p_phone text,
                                                    p_lines jsonb, p_details text)
returns text language plpgsql security definer set search_path = public as $$
declare v_branch public.branches; v_staff uuid; v_token text; v_order uuid;
begin
  select * into v_branch from public.branches where code = upper(coalesce(p_code, '')) and is_active and kind = 'sales';
  if v_branch.id is null then raise exception 'shop not found' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'the basket is empty' using errcode = 'P0001';
  end if;
  if jsonb_array_length(p_lines) > 30 then raise exception 'too many lines' using errcode = 'P0001'; end if;
  if length(coalesce(p_details, '')) > 1000 then raise exception 'the note is too long' using errcode = 'P0001'; end if;

  select s.id into v_staff from public.staff s join public.profiles pr on pr.staff_id = s.id
   where s.branch_id = v_branch.id and s.is_active and pr.is_active and pr.role in ('owner', 'sales_clerk')
     and s.staff_no = upper(trim(coalesce(p_ref, '')));
  if v_staff is null then
    select s.id into v_staff from public.staff s join public.profiles pr on pr.staff_id = s.id
     where s.branch_id = v_branch.id and s.is_active and pr.is_active and pr.role in ('sales_clerk', 'owner')
     order by (pr.role = 'sales_clerk') desc, s.created_at limit 1;
  end if;
  if v_staff is null then raise exception 'the shop is not open yet' using errcode = 'P0001'; end if;

  insert into public.order_links (branch_id, created_by_staff_id, expires_at, created_by)
  values (v_branch.id, v_staff, now() + interval '1 hour', null)
  returning token into v_token;
  perform public.public_submit_order(v_token, p_name, p_phone, p_lines);

  select order_id into v_order from public.order_links where token = v_token;
  if coalesce(trim(p_details), '') <> '' then
    update public.orders set note = coalesce(note, '') || E'\nWeb shop: ' || trim(p_details) where id = v_order;
  else
    update public.orders set note = coalesce(note, '') || E'\nWeb shop order' where id = v_order;
  end if;
  return v_token;
end $$;
revoke execute on function public.public_shop_order(text, text, text, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.public_shop_order(text, text, text, text, jsonb, text) to service_role;
