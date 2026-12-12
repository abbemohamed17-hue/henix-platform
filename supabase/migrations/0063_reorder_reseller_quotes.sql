-- 0063 Order again, reseller money view, quote follow-up.
--
-- A6 "Order again" on the customer's own page (/c/<token>): the page reads the customer's last
--    order (products and bags only) and fills the order form with it. The customer can change the
--    bags and sends it the normal way (public_customer_order): a new order with today's list
--    prices and status 'new', so staff approve it. Only that customer's own last order is shown;
--    a self-made (untrusted) page sees only orders made on that page, like its order list.
-- E2 Reseller (agrovet) portal: customers.is_reseller, set by owner or sales clerk on the customer
--    card (customers_update policy, audited by the customers trigger). For a reseller on a trusted
--    page, the page also shows balance, credit limit and what is left, open invoices with due
--    dates and payments made. Read-only and for that one customer only. Credit limits are not
--    enforced here (only shown).
-- A9 Quote follow-up: a public quote view link (/q/<token>): long random token, expiry, a rate
--    limit per token, showing that one quote only. Opening it counts: first opened at, last opened
--    at, open count. Kept in quote_views, not in quotes, so a customer opening the link does not
--    write an audit row each time and the quote itself stays untouched.
--
-- Rate limits: every public function here also counts hits per token in rate_limit_hits (the app
-- adds a limit per phone/IP on top).

-- ------------------------------------------------------------------------------------- shared
create or replace function public._token_hit(p_kind text, p_token text, p_max int, p_window_seconds int)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  return public.rate_limit_hit(p_kind || ':' || left(coalesce(p_token, ''), 64), p_max, p_window_seconds);
end $$;
revoke execute on function public._token_hit(text, text, int, int) from public, anon, authenticated;

-- ------------------------------------------------------------------------------------- A6
-- The customer's last order, to order the same again. Products and bags only: the page takes
-- names, today's prices and in/low/out from the product list it already shows. Null when the
-- link is not valid, the limit is reached, or there is no earlier order.
create or replace function public.public_customer_last_order(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pg public.customer_pages; v_order public.orders;
begin
  if p_token is null or length(p_token) < 40 then return null; end if;
  select * into pg from public.customer_pages where token = p_token and created_at > now() - interval '365 days';
  if pg.customer_id is null then return null; end if;
  if not exists (select 1 from public.customers c join public.branches b on b.id = c.branch_id and b.is_active
                  where c.id = pg.customer_id and c.is_active) then return null; end if;
  if not public._token_hit('cust-again', p_token, 120, 600) then return null; end if;
  select o.* into v_order from public.orders o
   where o.customer_id = pg.customer_id and o.status <> 'cancelled'
     and exists (select 1 from public.order_lines ol where ol.order_id = o.id)
     and (pg.trusted or exists (select 1 from public.order_links l where l.order_id = o.id and l.from_customer_page))
   order by o.ordered_at desc, o.number desc limit 1;
  if v_order.id is null then return null; end if;
  return jsonb_build_object(
    'number', v_order.number, 'ordered_at', v_order.ordered_at,
    'lines', (select jsonb_agg(jsonb_build_object('product_id', x.product_id, 'bags', x.bags) order by x.product_id)
                from (select ol.product_id, sum(ol.bags)::int as bags from public.order_lines ol
                       where ol.order_id = v_order.id group by ol.product_id) x));
end $$;
revoke execute on function public.public_customer_last_order(text) from public, anon, authenticated;
grant execute on function public.public_customer_last_order(text) to service_role;

-- ------------------------------------------------------------------------------------- E2
alter table public.customers add column if not exists is_reseller boolean not null default false;
comment on column public.customers.is_reseller is
  'Reseller (agrovet): their own page also shows balance, credit limit, open invoices and payments.';

-- Money view for a reseller's own page. Null unless the page is trusted (staff sent it to the
-- customer's own number) and the customer is marked as a reseller.
create or replace function public.public_customer_account(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pg public.customer_pages; v public.customers; v_cur text; v_invoiced bigint; v_paid bigint;
begin
  if p_token is null or length(p_token) < 40 then return null; end if;
  select * into pg from public.customer_pages where token = p_token and created_at > now() - interval '365 days';
  if pg.customer_id is null or not pg.trusted then return null; end if;
  select * into v from public.customers where id = pg.customer_id and is_active and is_reseller and not is_walk_in;
  if v.id is null then return null; end if;
  select currency into v_cur from public.branches where id = v.branch_id and is_active;
  if v_cur is null then return null; end if;
  if not public._token_hit('cust-account', p_token, 120, 600) then return null; end if;

  -- same sums as the customer_balances view
  select coalesce(sum(i.total_minor + coalesce((select sum(a.amount_minor) from public.invoice_adjustments a
                                                 where a.invoice_id = i.id), 0)), 0)::bigint
    into v_invoiced from public.invoices i where i.customer_id = v.id;
  select coalesce(sum(cp.amount_minor), 0)::bigint into v_paid from public.customer_payments cp where cp.customer_id = v.id;

  return jsonb_build_object(
    'currency', v_cur,
    'balance_minor', v_invoiced - v_paid,
    'credit_limit_minor', v.credit_limit_minor,
    'available_minor', case when v.credit_limit_minor is null then null
                            else greatest(v.credit_limit_minor - (v_invoiced - v_paid), 0) end,
    'invoices', coalesce((
      select jsonb_agg(jsonb_build_object('number', x.number, 'issued_on', x.issued_on, 'due_on', x.due_on,
                                          'total_minor', x.total_minor, 'open_minor', x.total_minor - x.paid,
                                          'overdue', x.due_on < current_date) order by x.due_on, x.number)
        from (select i.number, i.issued_on, i.due_on,
                     i.total_minor + coalesce((select sum(a.amount_minor) from public.invoice_adjustments a where a.invoice_id = i.id), 0) as total_minor,
                     coalesce((select sum(p.amount_minor) from public.customer_payments p where p.invoice_id = i.id), 0) as paid
                from public.invoices i
               where i.customer_id = v.id
                 and not exists (select 1 from public.invoice_adjustments a where a.invoice_id = i.id and a.kind = 'void')) x
       where x.total_minor - x.paid > 0), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('number', p.number, 'paid_on', p.paid_on, 'amount_minor', p.amount_minor,
                                          'method', p.method, 'invoice', i.number) order by p.paid_on desc, p.number desc)
        from (select * from public.customer_payments where customer_id = v.id order by paid_on desc, created_at desc limit 20) p
        left join public.invoices i on i.id = p.invoice_id), '[]'::jsonb));
end $$;
revoke execute on function public.public_customer_account(text) from public, anon, authenticated;
grant execute on function public.public_customer_account(text) to service_role;

-- ------------------------------------------------------------------------------------- A9
create table public.quote_views (
  quote_id uuid primary key references public.quotes(id),
  branch_id uuid not null references public.branches(id),
  token text not null unique check (length(token) >= 40),
  expires_at timestamptz not null,
  first_opened_at timestamptz,
  last_opened_at timestamptz,
  open_count integer not null default 0 check (open_count >= 0),
  created_at timestamptz not null default now()
);
create index on public.quote_views (branch_id);
alter table public.quote_views enable row level security;
create policy quote_views_read on public.quote_views for select to authenticated
  using (public.auth_can(array['owner','sales_clerk']::public.app_role[], branch_id));
revoke all on public.quote_views from anon;
revoke insert, update, delete, truncate on public.quote_views from authenticated;
grant select on public.quote_views to authenticated;
-- no insert/update/delete policies: only the functions below write

-- Staff (owner or sales clerk of the branch) get the quote's view link; made once, kept while the
-- quote is valid plus 30 days.
create or replace function public.quote_view_link(p_quote uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v public.quotes; v_token text; v_expires timestamptz;
begin
  select * into v from public.quotes where id = p_quote;
  if v.id is null then raise exception 'quote not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v.branch_id);
  if v.status = 'cancelled' then raise exception 'this quote is cancelled' using errcode = 'P0001'; end if;
  v_expires := (greatest(v.valid_until, current_date) + 31)::timestamptz;
  insert into public.quote_views (quote_id, branch_id, token, expires_at)
  values (v.id, v.branch_id, encode(extensions.gen_random_bytes(24), 'hex'), v_expires)
  on conflict (quote_id) do update set expires_at = greatest(public.quote_views.expires_at, excluded.expires_at)
  returning token into v_token;
  return v_token;
end $$;
revoke execute on function public.quote_view_link(uuid) from public, anon;
grant execute on function public.quote_view_link(uuid) to authenticated;

-- The customer opens the quote link: that one quote, nothing else (no stock, no cost, no other
-- customer). Each open is counted. Null when the link is unknown, expired, cancelled or over
-- the limit.
create or replace function public.public_quote_view(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare qv public.quote_views; v public.quotes; b public.branches; c public.customers;
begin
  if p_token is null or length(p_token) < 40 then return null; end if;
  select * into qv from public.quote_views where token = p_token and expires_at > now() for update;
  if qv.quote_id is null then return null; end if;
  if not public._token_hit('quote-view', p_token, 60, 600) then return null; end if;
  select * into v from public.quotes where id = qv.quote_id and status <> 'cancelled';
  if v.id is null then return null; end if;
  select * into b from public.branches where id = v.branch_id and is_active;
  if b.id is null then return null; end if;
  select * into c from public.customers where id = v.customer_id;
  update public.quote_views set open_count = open_count + 1, last_opened_at = now(),
         first_opened_at = coalesce(first_opened_at, now())
   where quote_id = qv.quote_id;
  return jsonb_build_object(
    'number', v.number, 'issued_on', v.issued_on, 'valid_until', v.valid_until, 'note', v.note,
    'status', v.status, 'currency', v.currency, 'expired', v.status = 'open' and v.valid_until < current_date,
    'customer', c.name,
    'branch', jsonb_build_object('name', b.name, 'address', b.address, 'phone', b.phone,
                                 'whatsapp', case when b.whatsapp_enabled then b.whatsapp_number end),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('name', p.name, 'bag_size_kg', p.bag_size_kg, 'bags', ql.bags,
                                                           'unit_price_minor', ql.unit_price_minor) order by ql.created_at, p.name)
                         from public.quote_lines ql join public.products p on p.id = ql.product_id
                        where ql.quote_id = v.id), '[]'::jsonb),
    'total_minor', (select coalesce(sum(ql.bags * ql.unit_price_minor), 0) from public.quote_lines ql where ql.quote_id = v.id));
end $$;
revoke execute on function public.public_quote_view(text) from public, anon, authenticated;
grant execute on function public.public_quote_view(text) to service_role;
