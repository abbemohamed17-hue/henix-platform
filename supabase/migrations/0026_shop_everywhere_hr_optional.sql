-- Web shop texts editable per branch, the shop open for every branch (Ngong too), HR module optional per branch.
alter table public.branches add column if not exists shop_title text check (length(shop_title) <= 120);
alter table public.branches add column if not exists shop_text text check (length(shop_text) <= 400);
alter table public.branches add column if not exists shop_promises text check (length(shop_promises) <= 200);
alter table public.branches add column if not exists hr_enabled boolean not null default true;

create or replace function public.public_shop(p_code text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('code', b.code, 'name', b.name, 'currency', b.currency,
                            'whatsapp', b.whatsapp_number, 'title', b.shop_title, 'text', b.shop_text,
                            'promises', b.shop_promises, 'products', public._shop_products(b.id))
  from public.branches b
  where b.code = upper(coalesce(p_code, '')) and b.is_active
$$;
create or replace function public.public_shop_order(p_code text, p_ref text, p_name text, p_phone text,
                                                    p_lines jsonb, p_details text)
returns text language plpgsql security definer set search_path = public as $$
declare v_branch public.branches; v_staff uuid; v_token text; v_order uuid;
begin
  select * into v_branch from public.branches where code = upper(coalesce(p_code, '')) and is_active;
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
revoke execute on function public.public_shop(text) from public, anon, authenticated;
grant execute on function public.public_shop(text) to service_role;
