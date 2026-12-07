-- Customer page hardening (review of 0031).
-- 1. The page token moves out of customers into customer_pages, readable only by the branch's
--    owner and sales clerks. An accountant with "customer balances" can read customers, and must
--    not be able to pick up a token and open a customer's orders.
-- 2. A page someone made for themselves on the sign-up form is "untrusted": nobody has proved the
--    number is theirs. It shows only the orders placed on that page. When staff confirm the WhatsApp
--    number, the link is replaced; staff send the new link to that number and it shows all orders.
--    A page staff made is trusted at once, because staff send it to the customer's own number.
-- 3. Staff can mark a "send me my page" request as done without making a new link.

create table if not exists public.customer_pages (
  customer_id uuid primary key references public.customers(id) on delete cascade,
  branch_id   uuid not null references public.branches(id),
  token       text not null unique check (length(token) >= 40),
  trusted     boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists customer_pages_branch on public.customer_pages (branch_id);
alter table public.customer_pages enable row level security;
revoke all on public.customer_pages from anon;
grant select on public.customer_pages to authenticated;
create policy customer_pages_read on public.customer_pages for select to authenticated
  using (public.auth_can(array['owner','sales_clerk']::public.app_role[], branch_id));
-- no insert/update/delete policies: only the functions below write tokens

-- Orders placed on a customer page are marked, so an untrusted page shows only those.
alter table public.order_links add column if not exists from_customer_page boolean not null default false;

-- Move existing tokens. Self sign-ups stay untrusted, staff-made pages are trusted.
insert into public.customer_pages (customer_id, branch_id, token, trusted, created_at)
select id, branch_id, page_token, registered_at is null, coalesce(registered_at, now())
  from public.customers where page_token is not null
on conflict (customer_id) do nothing;
update public.customers set page_token = null where page_token is not null;
alter table public.customers add constraint customers_page_token_moved check (page_token is null);
comment on column public.customers.page_token is 'Unused: tokens live in customer_pages (0031b).';

create or replace function public._new_page_token() returns text
language sql volatile set search_path = public as $$ select encode(extensions.gen_random_bytes(24), 'hex') $$;
revoke execute on function public._new_page_token() from public, anon, authenticated;

-- Staff (owner or sales clerk of the branch) make or renew a customer's page link.
create or replace function public.make_customer_page(p_customer uuid, p_renew boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare v public.customers; v_token text;
begin
  select * into v from public.customers where id = p_customer for update;
  if v.id is null then raise exception 'customer not found'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v.branch_id);
  if v.is_walk_in then raise exception 'walk-in customers have no page' using errcode = 'P0001'; end if;
  select token into v_token from public.customer_pages where customer_id = v.id;
  if v_token is null or p_renew then
    insert into public.customer_pages (customer_id, branch_id, token, trusted)
    values (v.id, v.branch_id, public._new_page_token(), true)
    on conflict (customer_id) do update set token = excluded.token, trusted = true, created_at = now()
    returning token into v_token;
  end if;
  update public.customers set link_requested_at = null where id = v.id;
  return v_token;
end $$;
revoke execute on function public.make_customer_page(uuid, boolean) from public, anon;
grant execute on function public.make_customer_page(uuid, boolean) to authenticated;

-- Staff saw a WhatsApp message from the number. A self-made page gets a new link now, so whoever
-- typed the number on the form loses access; staff send the new link to the confirmed number.
create or replace function public.confirm_customer_whatsapp(p_customer uuid, p_ok boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_branch uuid;
begin
  select branch_id into v_branch from public.customers where id = p_customer;
  if v_branch is null then raise exception 'customer not found'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_branch);
  update public.customers set whatsapp_confirmed_at = case when p_ok then now() end where id = p_customer;
  if p_ok then
    update public.customer_pages set token = public._new_page_token(), trusted = true, created_at = now()
     where customer_id = p_customer and not trusted;
  end if;
end $$;
revoke execute on function public.confirm_customer_whatsapp(uuid, boolean) from public, anon;
grant execute on function public.confirm_customer_whatsapp(uuid, boolean) to authenticated;

-- "Send me my page" handled (link sent on WhatsApp): clear the request, keep the link.
create or replace function public.close_page_request(p_customer uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_branch uuid;
begin
  select branch_id into v_branch from public.customers where id = p_customer;
  if v_branch is null then raise exception 'customer not found'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_branch);
  update public.customers set link_requested_at = null where id = p_customer;
end $$;
revoke execute on function public.close_page_request(uuid) from public, anon;
grant execute on function public.close_page_request(uuid) to authenticated;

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

  insert into public.customers (branch_id, name, phone, location, registered_at, note)
  values (v_branch.id, trim(p_name), v_phone, nullif(trim(coalesce(p_location, '')), ''), now(), 'Signed up on the web shop')
  returning id into v_id;
  insert into public.customer_pages (customer_id, branch_id, token, trusted)
  values (v_id, v_branch.id, public._new_page_token(), false)
  returning token into v_token;
  return jsonb_build_object('status', 'new', 'token', v_token);
end $$;
revoke execute on function public.public_register_customer(text, text, text, text) from public, anon, authenticated;
grant execute on function public.public_register_customer(text, text, text, text) to service_role;

create or replace function public.public_customer_page(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v public.customers; b public.branches; pg public.customer_pages;
begin
  if p_token is null or length(p_token) < 40 then return null; end if;
  select * into pg from public.customer_pages where token = p_token;
  if pg.customer_id is null then return null; end if;
  select * into v from public.customers where id = pg.customer_id and is_active;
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
      from (select * from public.orders o2
             where o2.customer_id = v.id
               and (pg.trusted or exists (select 1 from public.order_links l2
                                           where l2.order_id = o2.id and l2.from_customer_page))
             order by o2.ordered_at desc limit 30) o), '[]'::jsonb));
end $$;
revoke execute on function public.public_customer_page(text) from public, anon, authenticated;
grant execute on function public.public_customer_page(text) to service_role;

create or replace function public.public_customer_order(p_token text, p_lines jsonb, p_details text)
returns text language plpgsql security definer set search_path = public as $$
declare v public.customers; v_staff uuid; v_link text; v_order uuid;
begin
  select c.* into v from public.customer_pages pg join public.customers c on c.id = pg.customer_id
   where pg.token = p_token and length(p_token) >= 40 and c.is_active;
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

  insert into public.order_links (branch_id, customer_id, created_by_staff_id, expires_at, created_by, from_customer_page)
  values (v.branch_id, v.id, v_staff, now() + interval '1 hour', null, true)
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
