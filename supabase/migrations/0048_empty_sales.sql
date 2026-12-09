-- 2026-12-09 (Abbe: "Ta bort allt sälj som finns i systemet, gör den tomt"): remove every sale from production.
-- One-off, approved exception to the append-only rules (stock_moves, invoices, payments, dispatch lines).
-- Runs ONLY on the production database and ONLY if the sales data is exactly what was reviewed on 2026-12-09:
-- one counter sale ORD-MOG-2026-0001 (10 bags, USD 350 paid cash), its dispatch, invoice and payment,
-- and the auto-created Walk-in customer. Anything else (a new sale made since) stops the migration.
-- Keeps real customers (staff started adding them 2026-12-09) with their customer pages.
-- Keeps: received stock (receipts, lots, receipt stock moves), expenses, products, prices, staff, logins, settings.
-- A copy of every removed row is kept in schema sales_backup_20261209. Rows are deleted one by one,
-- so the audit triggers record each deletion in audit_log.
do $$
declare
  v_order uuid := 'b6d9a12a-22a1-4ac2-9d01-836fa04b2bf2';
  r record;
  guards text[][] := array[
    ['customer_payments', 'payments_append_only'],
    ['invoices', 'invoices_guard'],
    ['invoice_adjustments', 'invoice_adjustments_append_only'],
    ['dispatch_lines', 'dispatch_lines_append_only'],
    ['stock_moves', 'stock_moves_append_only']];
  i int;
begin
  if not exists (select 1 from auth.users where id = '92f657f6-a669-47d9-8201-6d9a9e7938fa') then
    raise notice 'empty sales skipped: not the production database';
    return;
  end if;

  if (select count(*) from public.orders) <> 1 or not exists (select 1 from public.orders where id = v_order)
     or (select count(*) from public.invoices) <> 1 or (select count(*) from public.customer_payments) <> 1
     or (select count(*) from public.dispatches) <> 1 or (select count(*) from public.invoice_adjustments) <> 0
     or (select count(*) from public.customers where is_walk_in) <> 1
     or exists (select 1 from public.orders o join public.customers c on c.id = o.customer_id where not c.is_walk_in)
     or (select count(*) from public.stock_moves where reason <> 'receipt') <> 1 then
    raise exception 'empty sales stopped: sales data differs from the reviewed state of 2026-12-09';
  end if;

  create schema if not exists sales_backup_20261209;
  revoke all on schema sales_backup_20261209 from public, anon, authenticated;
  create table sales_backup_20261209.orders as select * from public.orders;
  create table sales_backup_20261209.order_lines as select * from public.order_lines;
  create table sales_backup_20261209.order_links as select * from public.order_links where order_id is not null;
  create table sales_backup_20261209.dispatches as select * from public.dispatches;
  create table sales_backup_20261209.dispatch_lines as select * from public.dispatch_lines;
  create table sales_backup_20261209.delivery_stops as select * from public.delivery_stops;
  create table sales_backup_20261209.invoices as select * from public.invoices;
  create table sales_backup_20261209.invoice_adjustments as select * from public.invoice_adjustments;
  create table sales_backup_20261209.customer_payments as select * from public.customer_payments;
  create table sales_backup_20261209.customers as select * from public.customers where is_walk_in;
    create table sales_backup_20261209.stock_moves as select * from public.stock_moves where reason <> 'receipt';
  create table sales_backup_20261209.doc_numbers as select * from public.doc_numbers;

  for i in 1 .. array_length(guards, 1) loop
    execute format('alter table public.%I disable trigger %I', guards[i][1], guards[i][2]);
  end loop;

  delete from public.stock_moves where reason <> 'receipt';
  delete from public.delivery_stops;
  delete from public.customer_payments;
  delete from public.invoice_adjustments;
  delete from public.invoices;
  delete from public.dispatch_lines;
  delete from public.dispatches;
  delete from public.order_links where order_id is not null;
  delete from public.order_lines;
  delete from public.orders;
  delete from public.customers where is_walk_in;
  -- numbering starts again at 0001 for orders, delivery notes, invoices and payments
  delete from public.doc_numbers where doc_type in ('ORD', 'DN', 'INV', 'PAY');

  for i in 1 .. array_length(guards, 1) loop
    execute format('alter table public.%I enable trigger %I', guards[i][1], guards[i][2]);
  end loop;

  -- the guards must be back on
  for r in select c.relname, t.tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid
            join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and not t.tgisinternal and t.tgenabled = 'D' loop
    raise exception 'empty sales stopped: trigger %.% is still disabled', r.relname, r.tgname;
  end loop;
end $$;
