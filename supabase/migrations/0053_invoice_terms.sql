-- 0053 Payment terms on invoices: on the spot (0), 7, 14 or 30 days, with the due date.
--
-- * invoices.terms_days (0, 7, 14, 30; default 0 = pay on the spot) and invoices.due_on
--   (issued_on + terms_days, computed by the database, never typed).
-- * An invoice row stays locked (invoice_guard): only set_invoice_terms may change the terms,
--   and only while the invoice is not cancelled. The audit trigger on invoices records it.
-- * invoice_status gains terms_days, due_on and is_overdue (open money after the due date).
--   New columns are added at the end, so every existing reader keeps working.

alter table public.invoices
  add column if not exists terms_days integer not null default 0
    constraint invoices_terms_days_check check (terms_days in (0, 7, 14, 30)),
  add column if not exists due_on date generated always as (issued_on + terms_days) stored;

-- the row stays locked; terms change only through set_invoice_terms (runs as the owner role)
create or replace function public.invoice_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'invoices cannot be deleted' using errcode = '42501'; end if;
  if (to_jsonb(new) - array['pdf_path', 'terms_days', 'due_on']) <> (to_jsonb(old) - array['pdf_path', 'terms_days', 'due_on']) then
    raise exception 'invoices cannot be edited' using errcode = '42501';
  end if;
  if new.terms_days is distinct from old.terms_days and current_user in ('authenticated', 'anon') then
    raise exception 'invoices cannot be edited' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function public.set_invoice_terms(p_invoice uuid, p_days integer) returns date
language plpgsql security definer set search_path = public as $$
declare v public.invoices;
begin
  select * into v from public.invoices where id = p_invoice for update;
  if v.id is null then raise exception 'invoice not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v.branch_id);
  if p_days is null or p_days not in (0, 7, 14, 30) then
    raise exception 'payment terms must be on the spot, 7, 14 or 30 days' using errcode = 'P0001';
  end if;
  if public.invoice_is_void(v.id) then raise exception 'this invoice is cancelled' using errcode = 'P0001'; end if;
  update public.invoices set terms_days = p_days where id = p_invoice;
  return v.issued_on + p_days;
end $$;

revoke execute on function public.set_invoice_terms(uuid, integer) from public, anon;
grant execute on function public.set_invoice_terms(uuid, integer) to authenticated;

create or replace view public.invoice_status as
select i.id as invoice_id, i.branch_id, i.number, i.order_id, i.customer_id, i.issued_on,
       public.invoice_total(i.id) as total_minor, i.currency,
       coalesce(p.paid, 0)::bigint as paid_minor,
       (public.invoice_total(i.id) - coalesce(p.paid, 0))::bigint as open_minor,
       i.total_minor as original_minor,
       public.invoice_is_void(i.id) as is_void,
       i.terms_days, i.due_on,
       (not public.invoice_is_void(i.id) and public.invoice_total(i.id) - coalesce(p.paid, 0) > 0
        and i.due_on < current_date) as is_overdue
from public.invoices i
left join lateral (select sum(amount_minor) paid from public.customer_payments where invoice_id = i.id) p on true
where public.auth_can(array['owner','sales_clerk']::public.app_role[], i.branch_id)
   or public.auth_accountant_can('invoices', i.branch_id);
