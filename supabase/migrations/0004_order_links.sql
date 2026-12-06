-- Phase 3: private order links. Public access goes only through the two functions at the
-- bottom, which the server calls with the service key. They return one order, never stock
-- quantities, cost prices or other customers.

create table public.order_links (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  token text not null unique default encode(extensions.gen_random_bytes(32), 'hex') check (length(token) >= 40),
  created_by_staff_id uuid not null references public.staff(id),
  customer_id uuid references public.customers(id),
  order_id uuid unique references public.orders(id),
  expires_at timestamptz not null default now() + interval '7 days',
  revoked_at timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.order_links (branch_id, created_at desc);

-- simple fixed-window rate limit, written by the server (service key) only
create table public.rate_limit_hits (
  id bigint generated always as identity primary key,
  key text not null,
  at timestamptz not null default now()
);
create index on public.rate_limit_hits (key, at);
alter table public.rate_limit_hits enable row level security;
revoke all on public.rate_limit_hits from anon, authenticated;

create or replace function public.rate_limit_hit(p_key text, p_max int, p_window_seconds int) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  delete from public.rate_limit_hits where at < now() - interval '1 day';
  select count(*) into v_count from public.rate_limit_hits
   where key = p_key and at > now() - make_interval(secs => p_window_seconds);
  if v_count >= p_max then return false; end if;
  insert into public.rate_limit_hits (key) values (p_key);
  return true;
end $$;
revoke execute on function public.rate_limit_hit(text, int, int) from public, anon, authenticated;
grant execute on function public.rate_limit_hit(text, int, int) to service_role;

-- ---------------------------------------------------------------- staff side
create or replace function public.create_order_link(p_branch uuid, p_customer uuid default null, p_days int default 7)
returns text language plpgsql security definer set search_path = public as $$
declare v_token text;
begin
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], p_branch);
  if public.auth_staff_id() is null then raise exception 'your login has no staff row'; end if;
  if p_customer is not null and not exists
     (select 1 from public.customers where id = p_customer and branch_id = p_branch) then
    raise exception 'customer not found in this branch';
  end if;
  insert into public.order_links (branch_id, created_by_staff_id, customer_id, expires_at)
  values (p_branch, public.auth_staff_id(), p_customer, now() + make_interval(days => greatest(1, least(p_days, 30))))
  returning token into v_token;
  return v_token;
end $$;

create or replace function public.revoke_order_link(p_link uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_branch uuid;
begin
  select branch_id into v_branch from public.order_links where id = p_link;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_branch);
  update public.order_links set revoked_at = now() where id = p_link and revoked_at is null;
end $$;

-- ---------------------------------------------------------------- public side (service key only)
create or replace function public._public_order(p_order uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'number', o.number, 'status', o.status, 'ordered_at', o.ordered_at, 'currency', o.currency,
    'customer_name', c.name,
    'total_minor', public.order_total(o.id),
    'lines', coalesce((select jsonb_agg(jsonb_build_object(
        'name', p.name, 'name_so', p.name_so, 'bag_size_kg', p.bag_size_kg,
        'bags', ol.bags, 'unit_price_minor', ol.unit_price_minor) order by p.name)
      from public.order_lines ol join public.products p on p.id = ol.product_id
      where ol.order_id = o.id), '[]'::jsonb))
  from public.orders o join public.customers c on c.id = o.customer_id
  where o.id = p_order
$$;
revoke execute on function public._public_order(uuid) from public, anon, authenticated;

create or replace function public.public_order_link(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_link public.order_links; v_branch public.branches;
begin
  if p_token is null or length(p_token) < 40 then return null; end if;
  select * into v_link from public.order_links where token = p_token;
  if v_link.id is null then return null; end if;
  select * into v_branch from public.branches where id = v_link.branch_id;

  if v_link.revoked_at is not null or v_link.expires_at <= now() then
    -- nothing about the order: only how to reach the branch
    return jsonb_build_object('state', 'expired',
      'branch', jsonb_build_object('name', v_branch.name, 'whatsapp', v_branch.whatsapp_number));
  end if;

  if v_link.order_id is not null then
    return jsonb_build_object('state', 'ordered',
      'branch', jsonb_build_object('name', v_branch.name, 'whatsapp', v_branch.whatsapp_number,
                                   'currency', v_branch.currency),
      'order', public._public_order(v_link.order_id));
  end if;

  return jsonb_build_object('state', 'open',
    'branch', jsonb_build_object('name', v_branch.name, 'whatsapp', v_branch.whatsapp_number,
                                 'currency', v_branch.currency),
    'customer_name', (select name from public.customers where id = v_link.customer_id),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', sa.product_id, 'name', sa.name, 'name_so', sa.name_so, 'bag_size_kg', sa.bag_size_kg,
        'price_minor', cp.price_minor, 'currency', cp.currency,
        'stock', case when sa.available_bags <= 0 then 'out'
                      when sa.available_bags <= sa.reorder_level_bags then 'low' else 'in' end)
        order by sa.name)
      from (select s.branch_id, s.product_id, s.name, s.name_so, s.bag_size_kg, s.reorder_level_bags,
                   s.bags - coalesce((select sum(ol.bags) from public.order_lines ol join public.orders o on o.id = ol.order_id
                                       where o.branch_id = s.branch_id and ol.product_id = s.product_id and o.status = 'confirmed'
                                         and not exists (select 1 from public.dispatches d where d.order_id = o.id)), 0) as available_bags
            from (select p.id as product_id, v_link.branch_id as branch_id, p.name, p.name_so, p.bag_size_kg,
                         coalesce(pbs.reorder_level_bags, 0) as reorder_level_bags,
                         coalesce((select sum(m.qty_bags) from public.stock_moves m
                                   where m.branch_id = v_link.branch_id and m.product_id = p.id), 0) as bags
                  from public.products p
                  left join public.product_branch_settings pbs on pbs.product_id = p.id and pbs.branch_id = v_link.branch_id
                  where p.is_active and coalesce(pbs.is_sold_here, true)) s) sa
      join public.current_prices cp on cp.product_id = sa.product_id and cp.branch_id = sa.branch_id), '[]'::jsonb));
end $$;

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
  v_phone := regexp_replace(p_phone, '[^0-9+]', '', 'g');

  v_customer := v_link.customer_id;
  if v_customer is null then
    select id into v_customer from public.customers
     where branch_id = v_link.branch_id and not is_walk_in
       and regexp_replace(coalesce(phone, ''), '[^0-9+]', '', 'g') = v_phone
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

revoke execute on function public.public_order_link(text) from public, anon, authenticated;
revoke execute on function public.public_submit_order(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.public_order_link(text) to service_role;
grant execute on function public.public_submit_order(text, text, text, jsonb) to service_role;

-- ---------------------------------------------------------------- RLS
alter table public.order_links enable row level security;
create policy order_links_read on public.order_links for select to authenticated using (
  public.auth_can(array['owner','storekeeper','sales_clerk']::public.app_role[], branch_id)
  or public.auth_accountant_can('orders', branch_id));
revoke insert, update, delete, truncate on public.order_links from anon, authenticated;
revoke all on public.order_links from anon;

create trigger audit after insert or update or delete on public.order_links
  for each row execute function public.audit_row();
