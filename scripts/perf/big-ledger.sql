-- Fills a SCRATCH database (never production) with about two years of Mogadishu trading, to measure
-- the screens' queries at a realistic size. Triggers are off while loading; this is volume, not logic.
set session_replication_role = replica;
\set ON_ERROR_STOP 1
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1', 'perf-owner@local.test') on conflict do nothing;
insert into staff (id, staff_no, full_name, branch_id) select '00000000-0000-0000-0000-0000000000b1', 'EMP-9001', 'Perf Owner', id from branches where code = 'MOG' on conflict do nothing;
insert into profiles (id, staff_id, full_name, role, branch_id, is_active)
  select '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000b1', 'Perf Owner', 'owner', id, true from branches where code = 'MOG' on conflict do nothing;

create temp table b as select id from branches where code = 'MOG';
create temp table pr as select id, row_number() over (order by name) n from products;
insert into customers (branch_id, name, phone) select (select id from b), 'Customer ' || g, '+25261' || lpad(g::text, 7, '0') from generate_series(1, 5000) g;
create temp table cu as select id, row_number() over () n from customers where branch_id = (select id from b);

-- 2000 lots of 300 bags, 2 years
insert into finished_lots (branch_id, product_id, lot_no, received_on, bags_initial, cost_per_bag_minor, currency)
  select (select id from b), (select id from pr where n = 1 + g % 9), 'LOT-' || g, date '2025-01-01' + (g * 365 * 2 / 2000), 300, 1500, 'USD' from generate_series(1, 2000) g;
insert into stock_moves (branch_id, product_id, lot_id, qty_bags, reason, at, item_type)
  select branch_id, product_id, id, bags_initial, 'receipt', received_on, 'finished' from finished_lots;
create temp table lots as select id, product_id, row_number() over (order by received_on) n from finished_lots;

-- 60 000 orders, 3 lines each, all dispatched and invoiced, 80% paid
insert into orders (branch_id, number, customer_id, channel, status, currency, sold_by_staff_id, ordered_at, created_at)
  select (select id from b), 'ORD-PERF-' || g, (select id from cu where n = 1 + g % 5000), (array['link','whatsapp','counter'])[1 + g % 3]::order_channel,
         'delivered', 'USD', '00000000-0000-0000-0000-0000000000b1', timestamptz '2025-01-01' + (g * interval '17 minutes'), timestamptz '2025-01-01' + (g * interval '17 minutes')
  from generate_series(1, 60000) g;
create temp table ord as select id, customer_id, ordered_at, row_number() over (order by ordered_at) n from orders where number like 'ORD-PERF-%';
insert into order_lines (order_id, branch_id, product_id, bags, unit_price_minor, list_price_minor, currency)
  select o.id, (select id from b), (select id from pr where n = 1 + (o.n + k) % 9), 1 + (o.n + k) % 5, 2200, 2200, 'USD' from ord o cross join generate_series(0, 2) k;
insert into dispatches (branch_id, number, order_id, dispatched_at) select (select id from b), 'DSP-PERF-' || n, id, ordered_at + interval '1 hour' from ord;
insert into stock_moves (branch_id, product_id, lot_id, qty_bags, reason, at, item_type, ref_table, ref_id)
  select l.branch_id, l.product_id, (select id from lots where n = 1 + (o.n / 30) % 2000), -l.bags, 'dispatch', o.ordered_at + interval '1 hour', 'finished', 'orders', o.id
  from order_lines l join ord o on o.id = l.order_id;
insert into invoices (branch_id, number, order_id, dispatch_id, customer_id, issued_on, total_minor, currency)
  select (select id from b), 'INV-PERF-' || o.n, o.id, d.id, o.customer_id, o.ordered_at::date,
         (select sum(bags * unit_price_minor) from order_lines where order_id = o.id), 'USD'
  from ord o join dispatches d on d.order_id = o.id;
insert into customer_payments (branch_id, number, customer_id, invoice_id, amount_minor, currency, method, paid_on)
  select i.branch_id, 'PAY-PERF-' || row_number() over (), i.customer_id, i.id, i.total_minor, 'USD', 'cash', i.issued_on + 3
  from invoices i where i.number like 'INV-PERF-%' and random() < 0.8;
insert into expenses (branch_id, spent_on, category, amount_minor, currency)
  select (select id from b), date '2025-01-01' + g / 7, (array['Fuel','Rent','Wages','Transport'])[1 + g % 4], 1000 + g % 50000, 'USD' from generate_series(1, 5000) g;
set session_replication_role = origin;
analyze;
