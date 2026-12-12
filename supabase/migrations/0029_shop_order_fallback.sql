-- Web shop orders without ?ref=<staff_no> must still work: credit the first active sales clerk
-- (else the owner) of the branch, as 0012_shop did. The live 0026 had lost that fallback, so every
-- web shop order failed with "null value in column created_by_staff_id". Applied live 2026-12-07.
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
  if v_staff is null then
    -- the owner may have no staff row in this branch: use any active owner's staff row
    select s.id into v_staff from public.staff s join public.profiles pr on pr.staff_id = s.id
     where s.is_active and pr.is_active and pr.role = 'owner' order by s.created_at limit 1;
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
