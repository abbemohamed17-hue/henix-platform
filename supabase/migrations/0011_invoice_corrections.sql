-- Adjustment numbers are the invoice number plus -C1, -C2 ... (INV-MOG-2026-0004-C1).
-- Invoices stay immutable. A wrong invoice gets a correction note (new total) or is
-- cancelled (void). Both are append-only rows, numbered, audited, and shown on the invoice.

create table public.invoice_adjustments (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  invoice_id uuid not null references public.invoices(id),
  number text not null unique,
  kind text not null check (kind in ('correction', 'void')),
  amount_minor bigint not null,            -- change to the invoice total; negative lowers it
  currency text not null check (currency in ('USD', 'KES')),
  reason text not null check (length(trim(reason)) > 0),
  stock_returned boolean not null default false,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.invoice_adjustments (invoice_id);
create unique index invoice_adjustments_one_void on public.invoice_adjustments (invoice_id) where kind = 'void';

alter table public.invoice_adjustments enable row level security;
create trigger invoice_adjustments_append_only before update or delete on public.invoice_adjustments
  for each row execute function public.forbid_change();
create trigger audit after insert or update or delete on public.invoice_adjustments
  for each row execute function public.audit_row();
create policy invoice_adjustments_read on public.invoice_adjustments for select to authenticated using (
  public.auth_can(array['owner','sales_clerk']::public.app_role[], branch_id)
  or public.auth_accountant_can('invoices', branch_id));
revoke all on public.invoice_adjustments from anon;
revoke insert, update, delete on public.invoice_adjustments from authenticated;

-- Effective total of an invoice: original plus all adjustments.
create or replace function public.invoice_total(p_invoice uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select i.total_minor + coalesce((select sum(a.amount_minor) from public.invoice_adjustments a where a.invoice_id = i.id), 0)
  from public.invoices i where i.id = p_invoice
$$;
revoke execute on function public.invoice_total(uuid) from public, anon;
grant execute on function public.invoice_total(uuid) to authenticated;

create or replace function public.invoice_is_void(p_invoice uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.invoice_adjustments a where a.invoice_id = p_invoice and a.kind = 'void')
$$;
revoke execute on function public.invoice_is_void(uuid) from public, anon;
grant execute on function public.invoice_is_void(uuid) to authenticated;

-- Correct the amount of an invoice (wrong price, discount). Stock is not touched.
create or replace function public.correct_invoice(p_invoice uuid, p_new_total_minor bigint, p_reason text)
returns text language plpgsql security definer set search_path = public as $$
declare v_inv public.invoices; v_total bigint; v_paid bigint; v_no text;
begin
  select * into v_inv from public.invoices where id = p_invoice for update;
  if v_inv.id is null then raise exception 'invoice not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_inv.branch_id);
  if public.invoice_is_void(p_invoice) then raise exception 'this invoice is cancelled' using errcode = 'P0001'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'write the reason for the correction' using errcode = 'P0001'; end if;
  if p_new_total_minor is null or p_new_total_minor < 0 then raise exception 'the new total must be 0 or more' using errcode = 'P0001'; end if;
  v_total := public.invoice_total(p_invoice);
  select coalesce(sum(amount_minor), 0) into v_paid from public.customer_payments where invoice_id = p_invoice;
  if p_new_total_minor < v_paid then raise exception 'the new total is lower than what the customer already paid' using errcode = 'P0001'; end if;
  if p_new_total_minor = v_total then raise exception 'the new total is the same as now' using errcode = 'P0001'; end if;
  v_no := v_inv.number || '-C' || (select count(*) + 1 from public.invoice_adjustments where invoice_id = p_invoice);
  insert into public.invoice_adjustments (branch_id, invoice_id, number, kind, amount_minor, currency, reason)
  values (v_inv.branch_id, p_invoice, v_no, 'correction', p_new_total_minor - v_total, v_inv.currency, trim(p_reason));
  return v_no;
end $$;
revoke execute on function public.correct_invoice(uuid, bigint, text) from public, anon;
grant execute on function public.correct_invoice(uuid, bigint, text) to authenticated;

-- Cancel an invoice. Optionally the bags go back into stock (to the same lots).
create or replace function public.void_invoice(p_invoice uuid, p_reason text, p_return_stock boolean)
returns text language plpgsql security definer set search_path = public as $$
declare v_inv public.invoices; v_paid bigint; v_no text; v_adj uuid;
begin
  select * into v_inv from public.invoices where id = p_invoice for update;
  if v_inv.id is null then raise exception 'invoice not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_inv.branch_id);
  if public.invoice_is_void(p_invoice) then raise exception 'this invoice is already cancelled' using errcode = 'P0001'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'write the reason for cancelling' using errcode = 'P0001'; end if;
  select coalesce(sum(amount_minor), 0) into v_paid from public.customer_payments where invoice_id = p_invoice;
  if v_paid > 0 then raise exception 'this invoice has payments and cannot be cancelled; correct the amount instead' using errcode = 'P0001'; end if;
  v_no := v_inv.number || '-C' || (select count(*) + 1 from public.invoice_adjustments where invoice_id = p_invoice);
  insert into public.invoice_adjustments (branch_id, invoice_id, number, kind, amount_minor, currency, reason, stock_returned)
  values (v_inv.branch_id, p_invoice, v_no, 'void', -public.invoice_total(p_invoice), v_inv.currency, trim(p_reason), coalesce(p_return_stock, false))
  returning id into v_adj;
  if coalesce(p_return_stock, false) then
    insert into public.stock_moves (branch_id, product_id, lot_id, qty_bags, reason, ref_table, ref_id)
    select dl.branch_id, ol.product_id, dl.lot_id, dl.bags, 'return', 'invoice_adjustments', v_adj
    from public.dispatch_lines dl join public.order_lines ol on ol.id = dl.order_line_id
    where dl.dispatch_id = v_inv.dispatch_id;
  end if;
  update public.orders set status = 'cancelled' where id = v_inv.order_id;
  return v_no;
end $$;
revoke execute on function public.void_invoice(uuid, text, boolean) from public, anon;
grant execute on function public.void_invoice(uuid, text, boolean) to authenticated;

-- Views count the effective total and leave cancelled invoices out of sales.
create or replace view public.customer_balances as
select c.id as customer_id, c.branch_id, c.name, c.phone, c.location, c.credit_limit_minor,
       b.currency,
       coalesce(i.total, 0)::bigint as invoiced_minor,
       coalesce(p.total, 0)::bigint as paid_minor,
       (coalesce(i.total, 0) - coalesce(p.total, 0))::bigint as balance_minor
from public.customers c
join public.branches b on b.id = c.branch_id
left join lateral (select sum(public.invoice_total(id)) total from public.invoices where customer_id = c.id) i on true
left join lateral (select sum(amount_minor) total from public.customer_payments where customer_id = c.id) p on true
where public.auth_can(array['owner','sales_clerk']::public.app_role[], c.branch_id)
   or public.auth_accountant_can('customer_balances', c.branch_id);

create or replace view public.invoice_status as
select i.id as invoice_id, i.branch_id, i.number, i.order_id, i.customer_id, i.issued_on,
       public.invoice_total(i.id) as total_minor, i.currency,
       coalesce(p.paid, 0)::bigint as paid_minor,
       (public.invoice_total(i.id) - coalesce(p.paid, 0))::bigint as open_minor,
       i.total_minor as original_minor,
       public.invoice_is_void(i.id) as is_void
from public.invoices i
left join lateral (select sum(amount_minor) paid from public.customer_payments where invoice_id = i.id) p on true
where public.auth_can(array['owner','sales_clerk']::public.app_role[], i.branch_id)
   or public.auth_accountant_can('invoices', i.branch_id);

create or replace view public.sales_lines as
select i.branch_id, i.issued_on as day, i.currency, o.id as order_id, o.number as order_number,
       o.channel, o.sold_by_staff_id, s.staff_no, s.full_name as staff_name,
       ol.product_id, p.name as product_name, p.bag_size_kg,
       ol.bags, (ol.bags::bigint * ol.unit_price_minor) as amount_minor
from public.invoices i
join public.orders o on o.id = i.order_id
join public.order_lines ol on ol.order_id = o.id
join public.products p on p.id = ol.product_id
join public.staff s on s.id = o.sold_by_staff_id
where public.can_report(i.branch_id) and not public.invoice_is_void(i.id);

create or replace view public.daily_overview as
with days as (
  select branch_id, received_on as day from public.receipts where status = 'posted'
  union select branch_id, issued_on from public.invoices
  union select branch_id, paid_on from public.customer_payments
  union select branch_id, spent_on from public.expenses)
select d.branch_id, d.day, b.currency,
  coalesce((select sum(m.qty_bags) from public.stock_moves m join public.receipts r on r.id = m.ref_id
            where m.reason = 'receipt' and r.branch_id = d.branch_id and r.received_on = d.day), 0)::int as received_bags,
  coalesce((select sum(dl.bags) from public.dispatch_lines dl join public.invoices i on i.dispatch_id = dl.dispatch_id
            where i.branch_id = d.branch_id and i.issued_on = d.day and not public.invoice_is_void(i.id)), 0)::int as sold_bags,
  coalesce((select sum(public.invoice_total(id)) from public.invoices where branch_id = d.branch_id and issued_on = d.day), 0)::bigint as sales_minor,
  coalesce((select sum(amount_minor) from public.customer_payments where branch_id = d.branch_id and paid_on = d.day), 0)::bigint as payments_minor,
  coalesce((select sum(amount_minor) from public.expenses where branch_id = d.branch_id and spent_on = d.day), 0)::bigint as expenses_minor
from (select distinct branch_id, day from days) d
join public.branches b on b.id = d.branch_id
where public.can_report(d.branch_id);
