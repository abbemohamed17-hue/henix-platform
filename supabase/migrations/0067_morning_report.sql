-- 0067 Morning report: the owner's summary of yesterday, per branch, at 07:00 East Africa Time.
--
-- Shown in the app (/morning), as a notice on the owner's home until opened, and by email from a
-- Vercel Cron job when email is switched on. Nothing is stored except "who opened which day".
--
-- * morning_report(branch, day, late_days)          signed-in users. Owner of the branch, or an
--   accountant with the "reports" tick (same rule as the report views, can_report()). Sections the
--   accountant has no tick for come back as null: balances need "customer_balances" or "invoices",
--   low stock needs "stock", open orders need "orders"; the inbox is never shown to an accountant.
-- * morning_report_service(branch, day, late_days)  service key only (the cron job). Every section.
-- * _morning_report(...)                            the one query both use. Nobody calls it directly.
-- * morning_report_reads + mark_morning_read()      "opened" marks for the home notice. A person
--   reads only their own marks and writes them only through the function.
--
-- All numbers come from the base tables with the same rules as the views (daily_overview,
-- sales_lines, customer_balances, invoice_status, stock_by_product): void invoices do not count,
-- cancelled expenses do not count, money is bigint minor units in the branch currency.
-- Dates are East Africa Time (0057).

create table public.morning_report_reads (
  profile_id uuid not null references public.profiles(id),
  branch_id uuid not null references public.branches(id),
  day date not null,
  opened_at timestamptz not null default now(),
  primary key (profile_id, branch_id, day)
);
alter table public.morning_report_reads enable row level security;
create policy morning_reads_own on public.morning_report_reads for select to authenticated
  using ((select public.auth_is_active()) and profile_id = (select auth.uid()));
revoke all on public.morning_report_reads from anon;
revoke insert, update, delete, truncate on public.morning_report_reads from authenticated;
grant select on public.morning_report_reads to authenticated;

create or replace function public._morning_report(p_branch uuid, p_day date, p_late_days int,
  p_balances boolean, p_stock boolean, p_orders boolean, p_inbox boolean) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  b public.branches;
  v_late int := least(greatest(coalesce(p_late_days, 2), 1), 60);
  v_sales jsonb; v_top jsonb; v_in bigint; v_out bigint;
  v_owing jsonb; v_low jsonb; v_orders jsonb; v_inbox jsonb;
begin
  select * into b from public.branches where id = p_branch;
  if b.id is null then raise exception 'branch not found' using errcode = 'P0001'; end if;
  if p_day is null then raise exception 'day is missing' using errcode = 'P0001'; end if;

  -- sales: invoices issued that day, void ones left out (a sale happens when the invoice is issued)
  select jsonb_build_object('count', count(*), 'total_minor', coalesce(sum(t.total), 0)::bigint,
                            'bags', coalesce(sum(t.bags), 0)::bigint)
    into v_sales
    from (select i.total_minor + coalesce((select sum(a.amount_minor) from public.invoice_adjustments a where a.invoice_id = i.id), 0) as total,
                 (select coalesce(sum(ol.bags), 0) from public.order_lines ol where ol.order_id = i.order_id) as bags
            from public.invoices i
           where i.branch_id = p_branch and i.issued_on = p_day
             and not exists (select 1 from public.invoice_adjustments a where a.invoice_id = i.id and a.kind = 'void')) t;

  select coalesce(jsonb_agg(x order by x.total_minor desc, x.name), '[]'::jsonb) into v_top
    from (select p.name, sum(ol.bags)::bigint as bags, sum(ol.bags::bigint * ol.unit_price_minor)::bigint as total_minor
            from public.invoices i
            join public.order_lines ol on ol.order_id = i.order_id
            join public.products p on p.id = ol.product_id
           where i.branch_id = p_branch and i.issued_on = p_day
             and not exists (select 1 from public.invoice_adjustments a where a.invoice_id = i.id and a.kind = 'void')
           group by p.id, p.name
           order by 3 desc, 1
           limit 5) x;

  select coalesce(sum(amount_minor), 0)::bigint into v_in
    from public.customer_payments where branch_id = p_branch and paid_on = p_day;
  select coalesce(sum(amount_minor), 0)::bigint into v_out
    from public.expenses where branch_id = p_branch and spent_on = p_day and cancelled_at is null;

  -- who owes most at the end of the day, and how much of it was past its due date
  if p_balances then
    with inv as (
      select i.id, i.customer_id, i.due_on,
             i.total_minor + coalesce((select sum(a.amount_minor) from public.invoice_adjustments a where a.invoice_id = i.id), 0) as total,
             exists (select 1 from public.invoice_adjustments a where a.invoice_id = i.id and a.kind = 'void') as is_void
        from public.invoices i where i.branch_id = p_branch and i.issued_on <= p_day),
    bal as (
      select c.id, c.name, c.phone,
             coalesce((select sum(total) from inv where inv.customer_id = c.id), 0)
             - coalesce((select sum(cp.amount_minor) from public.customer_payments cp
                          where cp.customer_id = c.id and cp.paid_on <= p_day), 0) as balance
        from public.customers c where c.branch_id = p_branch),
    owing as (select * from bal where balance > 0),
    late as (
      select inv.customer_id,
             sum(greatest(inv.total - coalesce((select sum(cp.amount_minor) from public.customer_payments cp
                                                where cp.invoice_id = inv.id and cp.paid_on <= p_day), 0), 0)) as overdue
        from inv where not inv.is_void and inv.due_on <= p_day and inv.customer_id in (select id from owing)
       group by inv.customer_id),
    owed_rows as (
      select o.name, o.phone, o.balance::bigint as balance_minor,
             least(o.balance, coalesce(l.overdue, 0))::bigint as overdue_minor
        from owing o left join late l on l.customer_id = o.id)
    select jsonb_build_object(
             'total_minor', coalesce((select sum(balance_minor) from owed_rows), 0)::bigint,
             'overdue_minor', coalesce((select sum(overdue_minor) from owed_rows), 0)::bigint,
             'customers', coalesce((select jsonb_agg(r order by r.balance_minor desc, r.name)
                                      from (select * from owed_rows order by balance_minor desc, name limit 5) r), '[]'::jsonb))
      into v_owing;
  end if;

  -- products at or under their reorder level (only products with a level set, like the home screen)
  if p_stock then
    select coalesce(jsonb_agg(x order by x.bags, x.name), '[]'::jsonb) into v_low
      from (select p.name, coalesce(s.bags, 0)::bigint as bags, pbs.reorder_level_bags
              from public.products p
              join public.product_branch_settings pbs on pbs.product_id = p.id and pbs.branch_id = p_branch
              left join lateral (select sum(m.qty_bags)::bigint as bags from public.stock_moves m
                                  where m.branch_id = p_branch and m.product_id = p.id) s on true
             where p.is_active and pbs.is_sold_here and pbs.reorder_level_bags > 0
               and coalesce(s.bags, 0) <= pbs.reorder_level_bags) x;
  end if;

  -- orders not dispatched yet (new or confirmed); late = waiting late_days days or more this morning
  if p_orders then
    with pend as (
      select o.number, o.status::text as status, cu.name as customer,
             (p_day + 1) - (o.ordered_at at time zone 'Africa/Nairobi')::date as days
        from public.orders o left join public.customers cu on cu.id = o.customer_id
       where o.branch_id = p_branch and o.status in ('new', 'confirmed')
         and (o.ordered_at at time zone 'Africa/Nairobi')::date <= p_day)
    select jsonb_build_object(
             'open', (select count(*) from pend),
             'late_days', v_late,
             'late_count', (select count(*) from pend where days >= v_late),
             'late', coalesce((select jsonb_agg(x order by x.days desc, x.number)
                                 from (select * from pend where days >= v_late order by days desc, number limit 10) x), '[]'::jsonb))
      into v_orders;
  end if;

  -- requests from outside: new that day, and still unread now
  if p_inbox then
    select jsonb_build_object(
             'new_that_day', (select count(*) from public.inbox_items
                               where branch_id = p_branch and (created_at at time zone 'Africa/Nairobi')::date = p_day),
             'unread', (select count(*) from public.inbox_items where branch_id = p_branch and status = 'new'))
      into v_inbox;
  end if;

  return jsonb_build_object(
    'branch', jsonb_build_object('id', b.id, 'code', b.code, 'name', b.name, 'currency', b.currency),
    'day', p_day,
    'sales', v_sales || jsonb_build_object('top', v_top),
    'money_in_minor', v_in,
    'expenses_minor', v_out,
    'owing', v_owing,
    'low_stock', v_low,
    'orders', v_orders,
    'inbox', v_inbox);
end $$;
revoke all on function public._morning_report(uuid, date, int, boolean, boolean, boolean, boolean) from public, anon, authenticated, service_role;

-- Signed-in: owner of the branch, or an accountant with the reports tick (and only their ticked sections).
create or replace function public.morning_report(p_branch uuid, p_day date, p_late_days int default 2) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_owner boolean := public.auth_can(array['owner']::public.app_role[], p_branch);
begin
  if not (v_owner or public.auth_accountant_can('reports', p_branch)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return public._morning_report(p_branch, p_day, p_late_days,
    v_owner or public.auth_has_permission('customer_balances') or public.auth_has_permission('invoices'),
    v_owner or public.auth_has_permission('stock'),
    v_owner or public.auth_has_permission('orders'),
    v_owner);
end $$;
revoke all on function public.morning_report(uuid, date, int) from public, anon;
grant execute on function public.morning_report(uuid, date, int) to authenticated;

-- Service key (the 07:00 cron job): every section of one branch.
create or replace function public.morning_report_service(p_branch uuid, p_day date, p_late_days int default 2) returns jsonb
language sql stable security definer set search_path = public as $$
  select public._morning_report(p_branch, p_day, p_late_days, true, true, true, true)
$$;
revoke all on function public.morning_report_service(uuid, date, int) from public, anon, authenticated;
grant execute on function public.morning_report_service(uuid, date, int) to service_role;

-- "I opened the morning report of this day" (hides the notice on the home screen).
create or replace function public.mark_morning_read(p_branch uuid, p_day date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_report(p_branch) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_day is null then raise exception 'day is missing' using errcode = 'P0001'; end if;
  insert into public.morning_report_reads (profile_id, branch_id, day) values (auth.uid(), p_branch, p_day)
  on conflict do nothing;
end $$;
revoke all on function public.mark_morning_read(uuid, date) from public, anon;
grant execute on function public.mark_morning_read(uuid, date) to authenticated;
