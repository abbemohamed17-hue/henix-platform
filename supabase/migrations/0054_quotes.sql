-- 0054 Quotes (QUO-MOG-2026-0001): a price offer for a customer, valid until a date.
--
-- * A quote reserves no stock and is not a sale. One tap turns it into a normal order
--   (channel 'whatsapp', same ledger, rule 2); from then on the order is the truth.
-- * Quote lines keep the price offered. The order gets the offered price, or the list price
--   if the list price has gone down since (an order line is never above the list price).
-- * Rows are written only by the functions below (no insert/update policy). Owner and sales
--   clerk of the branch read them. Changes are audited.

alter table public.doc_numbers drop constraint doc_numbers_doc_type_check;
alter table public.doc_numbers add constraint doc_numbers_doc_type_check check (doc_type in
  ('EMP', 'RCV', 'ORD', 'DN', 'INV', 'PAY', 'CNT', 'GRN', 'SPY', 'BAT', 'LS', 'SLP', 'FLT', 'WO', 'WST', 'DR', 'QUO'));

create table public.quotes (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  number text not null unique,
  customer_id uuid not null references public.customers(id),
  issued_on date not null default current_date,
  valid_until date not null,
  currency text not null check (currency in ('USD', 'KES')),
  note text check (note is null or length(note) <= 500),
  status text not null default 'open' check (status in ('open', 'converted', 'cancelled')),
  order_id uuid references public.orders(id),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (valid_until >= issued_on),
  check ((status = 'converted') = (order_id is not null))
);
create index on public.quotes (branch_id, issued_on desc);
create index on public.quotes (customer_id);

create table public.quote_lines (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  quote_id uuid not null references public.quotes(id),
  product_id uuid not null references public.products(id),
  bags integer not null check (bags > 0 and bags <= 100000),
  unit_price_minor bigint not null check (unit_price_minor >= 0),
  list_price_minor bigint not null check (list_price_minor >= 0),
  currency text not null check (currency in ('USD', 'KES')),
  created_at timestamptz not null default now(),
  unique (quote_id, product_id)
);
create index on public.quote_lines (quote_id);

alter table public.quotes enable row level security;
alter table public.quote_lines enable row level security;
create policy quotes_read on public.quotes for select to authenticated
  using (public.auth_can(array['owner','sales_clerk']::public.app_role[], branch_id));
create policy quote_lines_read on public.quote_lines for select to authenticated
  using (public.auth_can(array['owner','sales_clerk']::public.app_role[], branch_id));
revoke all on public.quotes, public.quote_lines from anon;
revoke insert, update, delete, truncate on public.quotes, public.quote_lines from authenticated;

create trigger quote_lines_append_only before update or delete on public.quote_lines
  for each row execute function public.forbid_change();
create trigger audit after insert or update or delete on public.quotes
  for each row execute function public.audit_row();

create or replace function public.create_quote(p_branch uuid, p_customer uuid, p_lines jsonb,
  p_valid_until date, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_currency text; v_line record; v_price record; v_unit bigint; v_count int := 0;
begin
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], p_branch);
  select currency into v_currency from public.branches where id = p_branch and is_active;
  if v_currency is null then raise exception 'branch not active' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.customers where id = p_customer and branch_id = p_branch and is_active) then
    raise exception 'customer not found in this branch' using errcode = 'P0001';
  end if;
  if p_valid_until is null or p_valid_until < current_date then
    raise exception 'the quote must be valid until today or later' using errcode = 'P0001';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then raise exception 'lines must be a list' using errcode = 'P0001'; end if;

  insert into public.quotes (branch_id, number, customer_id, valid_until, currency, note)
  values (p_branch, public.next_doc_number(p_branch, 'QUO'), p_customer, p_valid_until, v_currency, nullif(trim(p_note), ''))
  returning id into v_id;

  for v_line in
    select (l ->> 'product_id')::uuid as product_id, sum((l ->> 'bags')::int) as bags,
           min(case when coalesce(l ->> 'unit_price_minor', '') ~ '^[0-9]{1,15}$' then (l ->> 'unit_price_minor')::bigint end) as typed
      from jsonb_array_elements(p_lines) l
     where coalesce(l ->> 'bags', '') ~ '^[0-9]{1,6}$' and (l ->> 'bags')::int > 0
     group by 1 loop
    select cp.price_minor, cp.currency into v_price from public.current_prices cp
      join public.products p on p.id = cp.product_id and p.is_active
     where cp.product_id = v_line.product_id and cp.branch_id = p_branch;
    if v_price.price_minor is null then raise exception 'product has no price in this branch' using errcode = 'P0001'; end if;
    v_unit := coalesce(v_line.typed, v_price.price_minor);
    if v_unit > v_price.price_minor then raise exception 'price cannot be above the list price' using errcode = 'P0001'; end if;
    insert into public.quote_lines (branch_id, quote_id, product_id, bags, unit_price_minor, list_price_minor, currency)
    values (p_branch, v_id, v_line.product_id, v_line.bags, v_unit, v_price.price_minor, v_price.currency);
    v_count := v_count + 1;
  end loop;
  if v_count = 0 then raise exception 'order has no bags' using errcode = 'P0001'; end if;
  return v_id;
end $$;

create or replace function public.convert_quote(p_quote uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v public.quotes; v_order uuid; v_lines jsonb;
begin
  select * into v from public.quotes where id = p_quote for update;
  if v.id is null then raise exception 'quote not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v.branch_id);
  if v.status = 'converted' then raise exception 'this quote is already an order' using errcode = 'P0001'; end if;
  if v.status = 'cancelled' then raise exception 'this quote is cancelled' using errcode = 'P0001'; end if;
  select jsonb_agg(jsonb_build_object('product_id', ql.product_id, 'bags', ql.bags,
           'unit_price_minor', least(ql.unit_price_minor, coalesce(cp.price_minor, ql.unit_price_minor))))
    into v_lines
    from public.quote_lines ql
    left join public.current_prices cp on cp.product_id = ql.product_id and cp.branch_id = ql.branch_id
   where ql.quote_id = p_quote;
  v_order := public._create_order(v.branch_id, v.customer_id, 'whatsapp', v_lines, 'From quote ' || v.number,
                                  public.auth_staff_id(), auth.uid());
  update public.quotes set status = 'converted', order_id = v_order where id = p_quote;
  return v_order;
end $$;

create or replace function public.cancel_quote(p_quote uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v public.quotes;
begin
  select * into v from public.quotes where id = p_quote for update;
  if v.id is null then raise exception 'quote not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v.branch_id);
  if v.status <> 'open' then raise exception 'only an open quote can be cancelled' using errcode = 'P0001'; end if;
  update public.quotes set status = 'cancelled' where id = p_quote;
end $$;

revoke execute on function public.create_quote(uuid, uuid, jsonb, date, text) from public, anon;
revoke execute on function public.convert_quote(uuid) from public, anon;
revoke execute on function public.cancel_quote(uuid) from public, anon;
grant execute on function public.create_quote(uuid, uuid, jsonb, date, text) to authenticated;
grant execute on function public.convert_quote(uuid) to authenticated;
grant execute on function public.cancel_quote(uuid) to authenticated;
grant select on public.quotes, public.quote_lines to authenticated;
