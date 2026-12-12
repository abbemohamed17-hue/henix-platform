-- 0060 CRM: keep customers buying again.
--
-- * customer_contacts: every call, WhatsApp, visit or note with a customer, with an outcome and
--   an optional follow-up date ("called, wants 50 bags Friday" + remind on Friday). Rows are
--   written only by the functions below. Logging a new contact closes the customer's older open
--   follow-ups (the follow-up happened). A follow-up can also be ticked done on its own.
-- * customer_crm: one row per active customer with the numbers the sales team needs to decide
--   whom to call: orders, last order, usual days between orders, when the next order is due,
--   open orders, balance, overdue money, last contact and next follow-up.
--   Usual gap = average days between the customer's orders (at least 3), or 30 days when the
--   customer has ordered only once. Cancelled orders do not count.
-- Owner and sales clerk of the branch read and write. Changes are audited.

create table public.customer_contacts (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  customer_id uuid not null references public.customers(id),
  kind text not null check (kind in ('call', 'whatsapp', 'visit', 'note')),
  outcome text check (outcome in ('ordered', 'will_order', 'no_answer', 'not_now', 'complaint', 'paid', 'promised_to_pay')),
  body text check (body is null or length(body) <= 1000),
  follow_up_on date,
  follow_up_done_at timestamptz,
  follow_up_done_by uuid,
  staff_id uuid references public.staff(id),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (follow_up_done_at is null or follow_up_on is not null)
);
create index on public.customer_contacts (customer_id, created_at desc);
create index customer_contacts_open_follow_up on public.customer_contacts (branch_id, follow_up_on)
  where follow_up_on is not null and follow_up_done_at is null;

alter table public.customer_contacts enable row level security;
create policy customer_contacts_read on public.customer_contacts for select to authenticated
  using (((select public.auth_all_branches()) or (branch_id = (select public.auth_branch()) and (select public.auth_is_active())))
         and (select public.auth_role()) = any (array['owner'::app_role, 'sales_clerk'::app_role]));
revoke all on public.customer_contacts from anon;
revoke insert, update, delete, truncate on public.customer_contacts from authenticated;
grant select on public.customer_contacts to authenticated;

create trigger audit after insert or update or delete on public.customer_contacts
  for each row execute function public.audit_row();

create or replace function public.log_customer_contact(p_customer uuid, p_kind text, p_outcome text,
  p_body text, p_follow_up_on date) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_branch uuid; v_id uuid;
begin
  select branch_id into v_branch from public.customers where id = p_customer and is_active and not is_walk_in;
  if v_branch is null then raise exception 'customer not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_branch);
  if p_kind is null or p_kind not in ('call', 'whatsapp', 'visit', 'note') then
    raise exception 'unknown contact kind' using errcode = 'P0001'; end if;
  if p_follow_up_on is not null and (p_follow_up_on < current_date or p_follow_up_on > current_date + 366) then
    raise exception 'the follow-up date must be today or within a year' using errcode = 'P0001'; end if;
  if nullif(trim(coalesce(p_body, '')), '') is null and p_outcome is null and p_follow_up_on is null then
    raise exception 'write a note, an outcome or a follow-up date' using errcode = 'P0001'; end if;

  -- this contact is the follow-up of any earlier open one
  update public.customer_contacts set follow_up_done_at = now(), follow_up_done_by = auth.uid()
   where customer_id = p_customer and follow_up_on is not null and follow_up_done_at is null;

  insert into public.customer_contacts (branch_id, customer_id, kind, outcome, body, follow_up_on, staff_id)
  values (v_branch, p_customer, p_kind, nullif(p_outcome, ''), nullif(trim(p_body), ''), p_follow_up_on, public.auth_staff_id())
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.finish_follow_up(p_contact uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v public.customer_contacts;
begin
  select * into v from public.customer_contacts where id = p_contact for update;
  if v.id is null then raise exception 'follow-up not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v.branch_id);
  if v.follow_up_on is null then raise exception 'this note has no follow-up' using errcode = 'P0001'; end if;
  if v.follow_up_done_at is not null then return; end if;
  update public.customer_contacts set follow_up_done_at = now(), follow_up_done_by = auth.uid() where id = p_contact;
end $$;

revoke execute on function public.log_customer_contact(uuid, text, text, text, date) from public, anon;
revoke execute on function public.finish_follow_up(uuid) from public, anon;
grant execute on function public.log_customer_contact(uuid, text, text, text, date) to authenticated;
grant execute on function public.finish_follow_up(uuid) to authenticated;

-- Not security_invoker: the WHERE limits rows to the reader's branch (owner and sales clerk),
-- like customer_balances. Money comes from the same sums as customer_balances / invoice_status.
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
       c.created_at
  from public.customers c
  join public.branches b on b.id = c.branch_id
  left join o on o.customer_id = c.id
  left join l on l.customer_id = c.id
  left join g on g.customer_id = c.id
  left join k on k.customer_id = c.id
  left join m on m.customer_id = c.id
 where c.is_active and not c.is_walk_in
   and ((select public.auth_all_branches()) or (c.branch_id = (select public.auth_branch()) and (select public.auth_is_active())))
   and (select public.auth_role()) = any (array['owner'::app_role, 'sales_clerk'::app_role]);

revoke all on public.customer_crm from anon;
revoke insert, update, delete, truncate on public.customer_crm from authenticated;
grant select on public.customer_crm to authenticated;
