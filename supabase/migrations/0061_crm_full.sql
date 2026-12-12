-- 0061 CRM, full version: customer details, leads, sales targets and results.
--
-- * customers: company, email, contact person, stage, source, the salesperson in charge and why a
--   lead was lost. Stage: lead -> interested -> ready -> customer, or lost. Existing customers are
--   'customer'. The first order of a lead makes it a customer (trigger). Owner and sales clerk
--   change these columns with the existing customers_update policy (audited by the customers trigger).
-- * create_lead(): add a potential customer with company, phone, email, source and stage.
-- * sales_targets: one money target per branch and month, optionally per salesperson. Only the
--   owner sets them (set_sales_target); owner and sales clerk read them. Audited.
-- * crm_sales_results(branch, month): invoiced sales per salesperson for the month with the
--   target, orders and new customers. Owner and sales clerk of the branch only (clerks do not
--   see sales_lines, so this function returns totals only, no margins or costs).
-- * customer_crm gains the new customer columns and the assigned salesperson's name.

alter table public.customers
  add column if not exists company text check (company is null or length(company) <= 120),
  add column if not exists email text check (email is null or (length(email) <= 200 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  add column if not exists contact_person text check (contact_person is null or length(contact_person) <= 120),
  add column if not exists stage text not null default 'customer' check (stage in ('lead', 'interested', 'ready', 'customer', 'lost')),
  add column if not exists source text check (source in ('whatsapp', 'webshop', 'walk_in', 'referral', 'visit', 'phone', 'market', 'other')),
  add column if not exists assigned_staff_id uuid references public.staff(id),
  add column if not exists lost_reason text check (lost_reason is null or length(lost_reason) <= 300),
  add column if not exists stage_changed_at timestamptz;
create index if not exists customers_stage on public.customers (branch_id, stage);

-- the stage clock
create or replace function public._customer_stage_clock() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.stage is distinct from old.stage then new.stage_changed_at := now(); end if;
  if new.stage <> 'lost' then new.lost_reason := null; end if;
  return new;
end $$;
drop trigger if exists customer_stage_clock on public.customers;
create trigger customer_stage_clock before insert or update of stage, lost_reason on public.customers
  for each row execute function public._customer_stage_clock();

-- the first real order makes a lead a customer
create or replace function public._order_makes_customer() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.customers set stage = 'customer'
   where id = new.customer_id and stage in ('lead', 'interested', 'ready', 'lost');
  return new;
end $$;
drop trigger if exists order_makes_customer on public.orders;
create trigger order_makes_customer after insert on public.orders
  for each row execute function public._order_makes_customer();
revoke execute on function public._customer_stage_clock(), public._order_makes_customer() from public, anon, authenticated;

create or replace function public.create_lead(p_branch uuid, p_name text, p_company text, p_phone text,
  p_email text, p_location text, p_source text, p_stage text, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], p_branch);
  if coalesce(trim(p_name), '') = '' then raise exception 'write a name' using errcode = 'P0001'; end if;
  if coalesce(p_stage, 'lead') not in ('lead', 'interested', 'ready') then
    raise exception 'a new lead is lead, interested or ready' using errcode = 'P0001'; end if;
  insert into public.customers (branch_id, name, company, phone, email, location, source, stage, note, assigned_staff_id)
  values (p_branch, trim(p_name), nullif(trim(p_company), ''), nullif(trim(p_phone), ''), nullif(lower(trim(p_email)), ''),
          nullif(trim(p_location), ''), nullif(p_source, ''), coalesce(p_stage, 'lead'), nullif(trim(p_note), ''), public.auth_staff_id())
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function public.create_lead(uuid, text, text, text, text, text, text, text, text) from public, anon;
grant execute on function public.create_lead(uuid, text, text, text, text, text, text, text, text) to authenticated;

-- Sales targets ------------------------------------------------------------------------------------
create table public.sales_targets (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  month date not null check (extract(day from month) = 1),
  staff_id uuid references public.staff(id),
  target_minor bigint not null check (target_minor >= 0 and target_minor <= 100000000000),
  currency text not null check (currency in ('USD', 'KES')),
  set_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
create unique index sales_targets_one on public.sales_targets (branch_id, month, coalesce(staff_id, '00000000-0000-0000-0000-000000000000'::uuid));

alter table public.sales_targets enable row level security;
create policy sales_targets_read on public.sales_targets for select to authenticated
  using (((select public.auth_all_branches()) or (branch_id = (select public.auth_branch()) and (select public.auth_is_active())))
         and (select public.auth_role()) = any (array['owner'::app_role, 'sales_clerk'::app_role]));
revoke all on public.sales_targets from anon;
revoke insert, update, delete, truncate on public.sales_targets from authenticated;
grant select on public.sales_targets to authenticated;
create trigger audit after insert or update or delete on public.sales_targets
  for each row execute function public.audit_row();

create or replace function public.set_sales_target(p_branch uuid, p_month date, p_staff uuid, p_target_minor bigint) returns void
language plpgsql security definer set search_path = public as $$
declare v_month date := date_trunc('month', p_month)::date; v_cur text;
begin
  perform public.require_role(array['owner']::public.app_role[], p_branch);
  select currency into v_cur from public.branches where id = p_branch;
  if p_staff is not null and not exists (select 1 from public.staff where id = p_staff and branch_id = p_branch) then
    raise exception 'staff not in this branch' using errcode = 'P0001'; end if;
  if p_target_minor is null then
    delete from public.sales_targets where branch_id = p_branch and month = v_month and staff_id is not distinct from p_staff;
    return;
  end if;
  if p_target_minor < 0 then raise exception 'the target cannot be below zero' using errcode = 'P0001'; end if;
  update public.sales_targets set target_minor = p_target_minor, set_by = auth.uid(), updated_at = now()
   where branch_id = p_branch and month = v_month and staff_id is not distinct from p_staff;
  if not found then
    insert into public.sales_targets (branch_id, month, staff_id, target_minor, currency)
    values (p_branch, v_month, p_staff, p_target_minor, v_cur);
  end if;
end $$;
revoke execute on function public.set_sales_target(uuid, date, uuid, bigint) from public, anon;
grant execute on function public.set_sales_target(uuid, date, uuid, bigint) to authenticated;

-- Results for one month: one row per salesperson who sold or has a target, plus a branch row (staff_id null).
create or replace function public.crm_sales_results(p_branch uuid, p_month date)
returns table (staff_id uuid, staff_name text, sales_minor bigint, orders int, new_customers int, target_minor bigint, currency text)
language plpgsql stable security definer set search_path = public as $$
declare v_from date := date_trunc('month', p_month)::date; v_to date := (date_trunc('month', p_month) + interval '1 month')::date;
begin
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], p_branch);
  return query
  with s as (
    select o.sold_by_staff_id as sid,
           sum(public.invoice_total(i.id))::bigint as amt, count(distinct o.id)::int as n
      from public.invoices i join public.orders o on o.id = i.order_id
     where i.branch_id = p_branch and i.issued_on >= v_from and i.issued_on < v_to and not public.invoice_is_void(i.id)
     group by o.sold_by_staff_id
  ), nc as (
    select c.assigned_staff_id as sid, count(*)::int as n
      from public.customers c
     where c.branch_id = p_branch and not c.is_walk_in
       and exists (select 1 from public.orders o where o.customer_id = c.id and o.status <> 'cancelled')
       and (select min(o.ordered_at) from public.orders o where o.customer_id = c.id and o.status <> 'cancelled') >= v_from
       and (select min(o.ordered_at) from public.orders o where o.customer_id = c.id and o.status <> 'cancelled') < v_to
     group by c.assigned_staff_id
  ), people as (
    select sid from s union select t.staff_id from public.sales_targets t
     where t.branch_id = p_branch and t.month = v_from and t.staff_id is not null
  )
  select p.sid, st.full_name, coalesce(s.amt, 0), coalesce(s.n, 0), coalesce(nc.n, 0),
         (select t.target_minor from public.sales_targets t where t.branch_id = p_branch and t.month = v_from and t.staff_id = p.sid),
         b.currency
    from people p
    join public.branches b on b.id = p_branch
    left join public.staff st on st.id = p.sid
    left join s on s.sid = p.sid
    left join nc on nc.sid = p.sid
  union all
  select null::uuid, 'Whole branch'::text,
         coalesce((select sum(s.amt) from s), 0)::bigint, coalesce((select sum(s.n) from s), 0)::int,
         coalesce((select sum(nc.n) from nc), 0)::int,
         (select t.target_minor from public.sales_targets t where t.branch_id = p_branch and t.month = v_from and t.staff_id is null),
         (select b.currency from public.branches b where b.id = p_branch);
end $$;
revoke execute on function public.crm_sales_results(uuid, date) from public, anon;
grant execute on function public.crm_sales_results(uuid, date) to authenticated;

-- customer_crm with the new columns (added at the end) ----------------------------------------------
create or replace view public.customer_crm as
with o as (
  select ord.customer_id, count(*)::int as orders_count,
         min(ord.ordered_at) as first_order_at, max(ord.ordered_at) as last_order_at,
         count(*) filter (where ord.status in ('new', 'confirmed', 'loaded'))::int as open_orders
    from public.orders ord
   where ord.status <> 'cancelled'
   group by ord.customer_id
), l as (
  select ord.customer_id, sum(ol.bags)::int as bags_total,
         sum(ol.bags) filter (where ord.ordered_at >= now() - interval '90 days')::int as bags_90d
    from public.orders ord join public.order_lines ol on ol.order_id = ord.id
   where ord.status <> 'cancelled'
   group by ord.customer_id
), g as (
  select o.customer_id,
         case when o.orders_count >= 2
              then greatest(3, round(extract(epoch from (o.last_order_at - o.first_order_at)) / 86400.0 / (o.orders_count - 1)))::int
              else 30 end as usual_gap_days
    from o
), k as (
  select cc.customer_id, max(cc.created_at) as last_contact_at,
         min(cc.follow_up_on) filter (where cc.follow_up_on is not null and cc.follow_up_done_at is null) as next_follow_up_on
    from public.customer_contacts cc
   group by cc.customer_id
), m as (
  select inv.customer_id,
         sum(inv.open_minor) filter (where inv.open_minor > 0 and not inv.is_void)::bigint as open_minor,
         sum(inv.open_minor) filter (where inv.is_overdue and not inv.is_void)::bigint as overdue_minor,
         min(inv.due_on) filter (where inv.is_overdue and not inv.is_void) as oldest_due_on
    from public.invoice_status inv
   group by inv.customer_id
)
select c.id as customer_id, c.branch_id, c.name, c.phone, c.location, c.credit_limit_minor, b.currency,
       c.whatsapp_confirmed_at,
       coalesce(o.orders_count, 0) as orders_count,
       o.first_order_at, o.last_order_at,
       coalesce(o.open_orders, 0) as open_orders,
       coalesce(l.bags_total, 0) as bags_total,
       coalesce(l.bags_90d, 0) as bags_90d,
       case when coalesce(o.orders_count, 0) > 0 then round(l.bags_total::numeric / o.orders_count)::int end as usual_bags,
       g.usual_gap_days,
       (o.last_order_at at time zone 'Africa/Nairobi')::date + g.usual_gap_days as next_order_due_on,
       (current_date - (o.last_order_at at time zone 'Africa/Nairobi')::date) as days_since_last_order,
       coalesce(m.open_minor, 0) as open_minor,
       coalesce(m.overdue_minor, 0) as overdue_minor,
       m.oldest_due_on,
       k.last_contact_at, k.next_follow_up_on,
       c.created_at,
       c.company, c.email, c.contact_person, c.stage, c.source, c.assigned_staff_id,
       st.full_name as assigned_name, c.lost_reason, c.stage_changed_at
  from public.customers c
  join public.branches b on b.id = c.branch_id
  left join public.staff st on st.id = c.assigned_staff_id
  left join o on o.customer_id = c.id
  left join l on l.customer_id = c.id
  left join g on g.customer_id = c.id
  left join k on k.customer_id = c.id
  left join m on m.customer_id = c.id
 where c.is_active and not c.is_walk_in
   and ((select public.auth_all_branches()) or (c.branch_id = (select public.auth_branch()) and (select public.auth_is_active())))
   and (select public.auth_role()) = any (array['owner'::app_role, 'sales_clerk'::app_role]);
