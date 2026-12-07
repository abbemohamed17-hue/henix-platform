-- Customer pages ("My Henix page"), without any paid WhatsApp service.
-- A customer registers with name + WhatsApp number on /shop/<code>/join, or staff make the page
-- from the customer card. The page has a long random token: it shows only that customer's orders
-- and lets them order again; orders land as normal orders (channel link) and take stock on dispatch
-- like every other order. A customer proves the number is theirs by sending one WhatsApp message
-- to the branch (wa.me); staff then tick "WhatsApp confirmed" on the customer card.

-- One phone format everywhere, so 0612.., 00252 61.. and +252 61.. are the same customer.
-- Mirrors normalizePhone() in lib/phone.ts.
create or replace function public.normalize_phone(p text) returns text
language plpgsql immutable set search_path = public as $$
declare d text := regexp_replace(coalesce(p, ''), '[^0-9+]', '', 'g');
begin
  if d = '' or d = '+' then return null; end if;
  if left(d, 2) = '00' then d := '+' || substr(d, 3); end if;
  if left(d, 1) = '0' and length(d) >= 9 then d := '+252' || substr(d, 2); end if;
  if left(d, 1) <> '+' then d := '+' || d; end if;
  return d;
end $$;
revoke execute on function public.normalize_phone(text) from public, anon;
grant execute on function public.normalize_phone(text) to authenticated, service_role;

alter table public.customers add column if not exists page_token text unique
  check (page_token is null or length(page_token) >= 40);
alter table public.customers add column if not exists registered_at timestamptz;          -- signed up themselves
alter table public.customers add column if not exists link_requested_at timestamptz;      -- existing number asked for its page
alter table public.customers add column if not exists whatsapp_confirmed_at timestamptz;  -- staff saw a message from the number
create index if not exists customers_phone_norm on public.customers (branch_id, public.normalize_phone(phone));

-- Staff (owner or sales clerk of the branch) make or renew a customer's page link.
create or replace function public.make_customer_page(p_customer uuid, p_renew boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare v public.customers;
begin
  select * into v from public.customers where id = p_customer for update;
  if v.id is null then raise exception 'customer not found'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v.branch_id);
  if v.is_walk_in then raise exception 'walk-in customers have no page' using errcode = 'P0001'; end if;
  if v.page_token is null or p_renew then
    update public.customers set page_token = encode(extensions.gen_random_bytes(24), 'hex'), link_requested_at = null
     where id = v.id returning page_token into v.page_token;
  end if;
  return v.page_token;
end $$;
revoke execute on function public.make_customer_page(uuid, boolean) from public, anon;
grant execute on function public.make_customer_page(uuid, boolean) to authenticated;

create or replace function public.confirm_customer_whatsapp(p_customer uuid, p_ok boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_branch uuid;
begin
  select branch_id into v_branch from public.customers where id = p_customer;
  if v_branch is null then raise exception 'customer not found'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_branch);
  update public.customers set whatsapp_confirmed_at = case when p_ok then now() end where id = p_customer;
end $$;
revoke execute on function public.confirm_customer_whatsapp(uuid, boolean) from public, anon;
grant execute on function public.confirm_customer_whatsapp(uuid, boolean) to authenticated;

-- Public sign-up. A new number gets its page at once (there is nothing to show yet).
-- A number that is already a customer never gets the page here: that would show someone's
-- orders to whoever types their number. Staff send the page link to that WhatsApp number instead.
create or replace function public.public_register_customer(p_code text, p_name text, p_phone text, p_location text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_branch public.branches; v_phone text := public.normalize_phone(p_phone); v_id uuid; v_token text;
begin
  select * into v_branch from public.branches where code = upper(coalesce(p_code, '')) and is_active;
  if v_branch.id is null then raise exception 'shop not found' using errcode = 'P0001'; end if;
  if coalesce(trim(p_name), '') = '' or length(trim(p_name)) > 80 then
    raise exception 'please write your name' using errcode = 'P0001';
  end if;
  if v_phone is null or length(v_phone) < 9 or length(v_phone) > 16 then
    raise exception 'please write your WhatsApp number' using errcode = 'P0001';
  end if;
  if length(coalesce(p_location, '')) > 120 then raise exception 'the area is too long' using errcode = 'P0001'; end if;

  select id into v_id from public.customers
   where branch_id = v_branch.id and not is_walk_in and public.normalize_phone(phone) = v_phone
   order by created_at limit 1;
  if v_id is not null then
    update public.customers set link_requested_at = now() where id = v_id;
    return jsonb_build_object('status', 'known');
  end if;

  insert into public.customers (branch_id, name, phone, location, registered_at, page_token, note)
  values (v_branch.id, trim(p_name), v_phone, nullif(trim(coalesce(p_location, '')), ''), now(),
          encode(extensions.gen_random_bytes(24), 'hex'), 'Signed up on the web shop')
  returning page_token into v_token;
  return jsonb_build_object('status', 'new', 'token', v_token);
end $$;
revoke execute on function public.public_register_customer(text, text, text, text) from public, anon, authenticated;
grant execute on function public.public_register_customer(text, text, text, text) to service_role;

-- What the customer sees on their page: their own name and orders, the branch contact and the
-- public product list (prices, in stock / few left). Never cost prices or stock numbers.
create or replace function public.public_customer_page(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v public.customers; b public.branches;
begin
  if p_token is null or length(p_token) < 40 then return null; end if;
  select * into v from public.customers where page_token = p_token and is_active;
  if v.id is null then return null; end if;
  select * into b from public.branches where id = v.branch_id and is_active;
  if b.id is null then return null; end if;
  return jsonb_build_object(
    'customer', jsonb_build_object('name', v.name, 'phone', v.phone, 'location', v.location,
                                   'whatsapp_confirmed', v.whatsapp_confirmed_at is not null),
    'branch', jsonb_build_object('code', b.code, 'name', b.name, 'currency', b.currency, 'address', b.address,
                                 'phone', b.phone, 'whatsapp', case when b.whatsapp_enabled then b.whatsapp_number end),
    'products', public._shop_products(b.id),
    'orders', coalesce((
      select jsonb_agg(jsonb_build_object('number', o.number, 'status', o.status, 'ordered_at', o.ordered_at,
                                          'currency', o.currency, 'total_minor', public.order_total(o.id),
                                          'link', (select l.token from public.order_links l
                                                    where l.order_id = o.id and l.expires_at > now() and l.revoked_at is null
                                                    order by l.created_at desc limit 1))
                       order by o.ordered_at desc)
      from (select * from public.orders where customer_id = v.id order by ordered_at desc limit 30) o), '[]'::jsonb));
end $$;
revoke execute on function public.public_customer_page(text) from public, anon, authenticated;
grant execute on function public.public_customer_page(text) to service_role;

-- Order from the customer's page. Same path as an order link: a link row tied to the customer,
-- then public_submit_order (prices from the price list, stock rules, status new for staff to confirm).
create or replace function public.public_customer_order(p_token text, p_lines jsonb, p_details text)
returns text language plpgsql security definer set search_path = public as $$
declare v public.customers; v_staff uuid; v_link text; v_order uuid;
begin
  select * into v from public.customers where page_token = p_token and length(p_token) >= 40 and is_active;
  if v.id is null then raise exception 'link expired' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'the basket is empty' using errcode = 'P0001';
  end if;
  if jsonb_array_length(p_lines) > 30 then raise exception 'too many lines' using errcode = 'P0001'; end if;
  if length(coalesce(p_details, '')) > 1000 then raise exception 'the note is too long' using errcode = 'P0001'; end if;

  select s.id into v_staff from public.staff s join public.profiles pr on pr.staff_id = s.id
   where s.branch_id = v.branch_id and s.is_active and pr.is_active and pr.role in ('sales_clerk', 'owner')
   order by (pr.role = 'sales_clerk') desc, s.created_at limit 1;
  if v_staff is null then
    select s.id into v_staff from public.staff s join public.profiles pr on pr.staff_id = s.id
     where s.is_active and pr.is_active and pr.role = 'owner' order by s.created_at limit 1;
  end if;
  if v_staff is null then raise exception 'the shop is not open yet' using errcode = 'P0001'; end if;

  insert into public.order_links (branch_id, customer_id, created_by_staff_id, expires_at, created_by)
  values (v.branch_id, v.id, v_staff, now() + interval '1 hour', null)
  returning token into v_link;
  perform public.public_submit_order(v_link, v.name, coalesce(v.phone, '-'), p_lines);
  select order_id into v_order from public.order_links where token = v_link;
  update public.orders set note = coalesce(note, '') || E'\nCustomer page order'
         || case when coalesce(trim(p_details), '') <> '' then ': ' || trim(p_details) else '' end
   where id = v_order;
  return v_link;
end $$;
revoke execute on function public.public_customer_order(text, jsonb, text) from public, anon, authenticated;
grant execute on function public.public_customer_order(text, jsonb, text) to service_role;

-- Web shop and order-link orders find the customer by the normalized number (was: digits only,
-- so 0612.. and +25261.. became two customers). Same function as 0004 otherwise.
create or replace function public.public_submit_order(p_token text, p_name text, p_phone text, p_lines jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_link public.order_links; v_customer uuid; v_order uuid; v_phone text;
begin
  select * into v_link from public.order_links where token = p_token for update;
  if v_link.id is null or v_link.revoked_at is not null or v_link.expires_at <= now() then
    raise exception 'link expired' using errcode = 'P0001';
  end if;
  if v_link.order_id is not null then raise exception 'this link has already been used' using errcode = 'P0001'; end if;
  if coalesce(trim(p_name), '') = '' or coalesce(trim(p_phone), '') = '' then
    raise exception 'name and phone are required' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l
             where coalesce(l ->> 'bags', '0') !~ '^[0-9]+$' or (l ->> 'bags')::int > 5000) then
    raise exception 'bags must be a whole number' using errcode = 'P0001';
  end if;
  v_phone := public.normalize_phone(p_phone);

  v_customer := v_link.customer_id;
  if v_customer is null then
    select id into v_customer from public.customers
     where branch_id = v_link.branch_id and not is_walk_in
       and public.normalize_phone(phone) = v_phone
     order by created_at limit 1;
  end if;
  if v_customer is null then
    insert into public.customers (branch_id, name, phone) values (v_link.branch_id, trim(p_name), v_phone)
    returning id into v_customer;
  end if;

  v_order := public._create_order(v_link.branch_id, v_customer, 'link', p_lines,
                                  'Order link. Name given: ' || trim(p_name) || ', phone: ' || v_phone,
                                  v_link.created_by_staff_id, null);
  -- the same link now shows the order; keep it readable for 30 days so the customer can follow it
  update public.order_links set order_id = v_order, customer_id = v_customer,
         expires_at = greatest(expires_at, now() + interval '30 days')
   where id = v_link.id;
  return public._public_order(v_order);
end $$;
