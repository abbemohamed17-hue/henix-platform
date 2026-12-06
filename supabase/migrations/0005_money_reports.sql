-- Phase 4: expenses, report views, owner overview.

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  spent_on date not null default current_date,
  category text not null check (length(trim(category)) > 0),
  description text,
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null check (currency in ('USD', 'KES')),
  receipt_photo_path text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.expenses (branch_id, spent_on desc);

create or replace function public.expense_defaults() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.currency := (select currency from public.branches where id = new.branch_id);
  if tg_op = 'INSERT' then new.created_by := auth.uid(); end if;
  return new;
end $$;
create trigger expenses_defaults before insert or update on public.expenses
  for each row execute function public.expense_defaults();
create trigger audit after insert or update or delete on public.expenses
  for each row execute function public.audit_row();

alter table public.expenses enable row level security;
create policy expenses_read on public.expenses for select to authenticated using (
  public.auth_can(array['owner','sales_clerk']::public.app_role[], branch_id)
  or public.auth_accountant_can('expenses', branch_id));
create policy expenses_insert on public.expenses for insert to authenticated
  with check (public.auth_can(array['owner','sales_clerk']::public.app_role[], branch_id));
create policy expenses_owner_change on public.expenses for update to authenticated
  using (public.auth_is_owner()) with check (public.auth_is_owner());
create policy expenses_owner_delete on public.expenses for delete to authenticated
  using (public.auth_is_owner());
revoke all on public.expenses from anon;

-- ---------------------------------------------------------------- reports
-- Report views run as their owner and filter with can_report(): owner, or an accountant
-- with the "reports" tick, in their branch.
create or replace function public.can_report(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.auth_can(array['owner']::public.app_role[], b) or public.auth_accountant_can('reports', b)
$$;

-- one row per invoiced order line (a sale happens when the invoice is issued)
create view public.sales_lines as
select i.branch_id, i.issued_on as day, i.currency, o.id as order_id, o.number as order_number,
       o.channel, o.sold_by_staff_id, s.staff_no, s.full_name as staff_name,
       ol.product_id, p.name as product_name, p.bag_size_kg,
       ol.bags, (ol.bags::bigint * ol.unit_price_minor) as amount_minor
from public.invoices i
join public.orders o on o.id = i.order_id
join public.order_lines ol on ol.order_id = o.id
join public.products p on p.id = ol.product_id
join public.staff s on s.id = o.sold_by_staff_id
where public.can_report(i.branch_id);

create view public.sales_by_day as
select branch_id, day, currency, count(distinct order_id)::int as orders, sum(bags)::int as bags,
       sum(amount_minor)::bigint as total_minor
from public.sales_lines group by 1, 2, 3;

create view public.sales_by_product as
select branch_id, day, currency, product_id, product_name, bag_size_kg,
       sum(bags)::int as bags, sum(amount_minor)::bigint as total_minor
from public.sales_lines group by 1, 2, 3, 4, 5, 6;

create view public.sales_by_staff as
select branch_id, day, currency, sold_by_staff_id, staff_no, staff_name,
       count(distinct order_id)::int as orders, sum(bags)::int as bags, sum(amount_minor)::bigint as total_minor
from public.sales_lines group by 1, 2, 3, 4, 5, 6;

create view public.sales_by_channel as
select branch_id, day, currency, channel,
       count(distinct order_id)::int as orders, sum(bags)::int as bags, sum(amount_minor)::bigint as total_minor
from public.sales_lines group by 1, 2, 3, 4;

create view public.stock_value as
select l.branch_id, l.product_id, p.name as product_name, p.bag_size_kg, l.currency,
       sum(s.bags)::int as bags, sum(s.bags::bigint * l.cost_per_bag_minor)::bigint as value_minor
from public.finished_lots l
join public.products p on p.id = l.product_id
join lateral (select coalesce(sum(qty_bags), 0) as bags from public.stock_moves m where m.lot_id = l.id) s on true
where public.can_report(l.branch_id)
group by 1, 2, 3, 4, 5;

create view public.expenses_by_category as
select branch_id, date_trunc('month', spent_on)::date as month, currency, category,
       count(*)::int as entries, sum(amount_minor)::bigint as total_minor
from public.expenses
where public.can_report(branch_id)
group by 1, 2, 3, 4;

-- owner overview: one row per branch per day
create view public.daily_overview as
with days as (
  select branch_id, received_on as day from public.receipts where status = 'posted'
  union select branch_id, issued_on from public.invoices
  union select branch_id, paid_on from public.customer_payments
  union select branch_id, spent_on from public.expenses)
select d.branch_id, d.day, b.currency,
  coalesce((select sum(m.qty_bags) from public.stock_moves m join public.receipts r on r.id = m.ref_id
            where m.reason = 'receipt' and r.branch_id = d.branch_id and r.received_on = d.day), 0)::int as received_bags,
  coalesce((select sum(dl.bags) from public.dispatch_lines dl join public.invoices i on i.dispatch_id = dl.dispatch_id
            where i.branch_id = d.branch_id and i.issued_on = d.day), 0)::int as sold_bags,
  coalesce((select sum(total_minor) from public.invoices where branch_id = d.branch_id and issued_on = d.day), 0)::bigint as sales_minor,
  coalesce((select sum(amount_minor) from public.customer_payments where branch_id = d.branch_id and paid_on = d.day), 0)::bigint as payments_minor,
  coalesce((select sum(amount_minor) from public.expenses where branch_id = d.branch_id and spent_on = d.day), 0)::bigint as expenses_minor
from (select distinct branch_id, day from days) d
join public.branches b on b.id = d.branch_id
where public.can_report(d.branch_id);

revoke all on public.sales_lines, public.sales_by_day, public.sales_by_product, public.sales_by_staff,
  public.sales_by_channel, public.stock_value, public.expenses_by_category, public.daily_overview from anon;
