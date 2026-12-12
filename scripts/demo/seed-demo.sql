-- Demo data for the separate DEMO database only (Supabase project "henix-demo").
-- NEVER run this on the production database: it creates a made-up mill and sales branch.
-- Expects: all migrations applied, an empty database, and the demo auth users created by
-- scripts/demo/auth-users.sql (ids below). Runs as the database owner and switches the
-- acting user with request.jwt.claims so every posting function checks rights as in the app.
do $guard$ begin
  if exists (select 1 from public.orders) or exists (select 1 from public.deliveries) then
    raise exception 'database is not empty: demo seed only runs on a fresh demo database';
  end if;
end $guard$;

create or replace function pg_temp.act(p uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
$$;

do $demo$
declare
  -- fixed ids of the demo logins (same as auth-users.sql)
  u_owner uuid := 'd0000000-0000-4000-8000-000000000001';
  u_clerk uuid := 'd0000000-0000-4000-8000-000000000002';
  u_store uuid := 'd0000000-0000-4000-8000-000000000003';
  u_acct  uuid := 'd0000000-0000-4000-8000-000000000004';
  u_gate  uuid := 'd0000000-0000-4000-8000-000000000005';
  u_op    uuid := 'd0000000-0000-4000-8000-000000000006';
  u_mech  uuid := 'd0000000-0000-4000-8000-000000000007';
  u_nclerk uuid := 'd0000000-0000-4000-8000-000000000008';
  mog uuid; ngo uuid;
  s uuid; r uuid; b uuid; o uuid; c uuid; m uuid; f uuid; d uuid; sh uuid; inv uuid;
  p record; mat record;
  prod jsonb := '{}'; mats jsonb := '{}'; sup jsonb := '{}'; cust jsonb := '{}'; mach jsonb := '{}';
  t date := current_date;
begin
  -- branches
  insert into public.branches (code, name, kind, currency, whatsapp_number, is_active)
  values ('MOG', 'Mogadishu', 'sales', 'USD', '+252610000001', true),
         ('NGO', 'Nairobi', 'mill', 'KES', '+254700000001', true);
  select id into mog from public.branches where code = 'MOG';
  select id into ngo from public.branches where code = 'NGO';

  -- products (the 8 real Henix products) with prices in both branches
  for p in select * from (values
      ('Broiler Finisher Pellets 50kg', 'BROILER FINISHER PELLETS', 3900, 470000),
      ('Broiler Starter Crumbs 50kg', 'BROILER STARTER CRUMBS', 4200, 505000),
      ('Camel Pellets 50kg', 'CAMEL PELLETS', 3600, 430000),
      ('Kienyeji Pellets 50kg', 'KIENYEJI PELLETS', 3200, 385000),
      ('Layer Chick Crumbs 50kg', 'LAYER CHICK CRUMBS', 3800, 455000),
      ('Layer Chick Mash 50kg', 'LAYER CHICK MASH', 3700, 445000),
      ('Layer Growers Mash 50kg', 'LAYER GROWERS MASH', 3500, 420000),
      ('Layers Mash Premium 50kg', 'LAYERS MASH PREMIUM', 3600, 430000)) v(name, imp, usd, kes) loop
    insert into public.products (name, bag_size_kg, import_name) values (p.name, 50, p.imp) returning id into s;
    prod := prod || jsonb_build_object(p.imp, s);
    insert into public.product_prices (product_id, branch_id, price_minor, currency, valid_from)
    values (s, mog, p.usd, 'USD', now() - interval '30 days'), (s, ngo, p.kes, 'KES', now() - interval '30 days');
    insert into public.product_branch_settings (product_id, branch_id, reorder_level_bags)
    values (s, mog, 40), (s, ngo, 100);
  end loop;

  -- staff and logins
  insert into public.staff (full_name, title, branch_id, phone, department, started_on) values
    ('Ahmed Abdi', 'General manager', mog, '+252610000001', 'office', '2024-01-08'),
    ('Faadumo Ali', 'Sales clerk', mog, '+252610000002', 'office', '2025-03-01'),
    ('Hassan Omar', 'Storekeeper', mog, '+252610000003', 'stock', '2024-06-15'),
    ('Peter Kamau', 'Gate clerk', ngo, '+254700000005', 'gate', '2023-09-01'),
    ('Grace Wanjiku', 'Production operator', ngo, '+254700000006', 'production', '2022-02-14'),
    ('John Otieno', 'Mechanic', ngo, '+254700000007', 'machines', '2021-11-01'),
    ('Mary Achieng', 'Sales clerk Kenya', ngo, '+254700000008', 'office', '2024-04-20'),
    ('Samuel Mutua', 'Mill operator', ngo, '+254700000009', 'production', '2023-01-10'),
    ('Esther Njeri', 'Quality controller', ngo, '+254700000010', 'quality', '2022-07-01'),
    ('David Kiptoo', 'Loader', ngo, '+254700000011', 'transport', '2024-08-05'),
    ('Lucy Wambui', 'Storekeeper Nairobi', ngo, '+254700000012', 'stock', '2023-05-22');
  insert into public.profiles (id, staff_id, full_name, phone, email, role, branch_id, is_active)
  select x.id, (select id from public.staff where phone = x.phone), x.name, x.phone, x.email, x.role::public.app_role, x.branch, true
  from (values
    (u_owner, 'Ahmed Abdi', '+252610000001', null, 'owner', null::uuid),
    (u_clerk, 'Faadumo Ali', '+252610000002', null, 'sales_clerk', mog),
    (u_store, 'Hassan Omar', '+252610000003', null, 'storekeeper', mog),
    (u_acct, 'Asha Hussein', null, 'accountant.demo@henix.app', 'accountant', mog),
    (u_gate, 'Peter Kamau', '+254700000005', null, 'gate_clerk', ngo),
    (u_op, 'Grace Wanjiku', '+254700000006', null, 'production_operator', ngo),
    (u_mech, 'John Otieno', '+254700000007', null, 'mechanic', ngo),
    (u_nclerk, 'Mary Achieng', '+254700000008', null, 'sales_clerk', ngo)) x(id, name, phone, email, role, branch);
  insert into public.profile_permissions (profile_id, permission)
  select u_acct, unnest(array['reports','invoices','payments','expenses','customer_balances','orders','stock','mill'])::public.app_permission;

  -- ================= NAIROBI MILL =================
  for mat in select * from (values
      ('White maize', 'grain', 90), ('Yellow maize', 'grain', 90), ('Wheat bran', 'byproduct', 50),
      ('Soya cake', 'protein', 50), ('Sunflower cake', 'protein', 50), ('Fishmeal', 'protein', 50),
      ('Limestone', 'mineral', 50), ('Dicalcium phosphate', 'mineral', 25), ('Layer premix', 'premix', 25),
      ('Broiler premix', 'premix', 25)) v(name, kind, kg) loop
    insert into public.materials (name, kind, bag_kg) values (mat.name, mat.kind, mat.kg) returning id into s;
    mats := mats || jsonb_build_object(mat.name, s);
    insert into public.material_branch_settings (material_id, branch_id, reorder_level_kg)
    values (s, ngo, case mat.kind when 'grain' then 20000 when 'protein' then 8000 else 1000 end);
  end loop;

  perform pg_temp.act(u_owner);
  for mat in select * from (values
      ('Kiprono Farmers Group', 'farmer_group', 'Eldoret', '+254722410118'),
      ('Nakuru Grain Traders', 'trader', 'Nakuru', '+254733220451'),
      ('Mombasa Marine Products', 'importer', 'Mombasa', '+254711908330'),
      ('Unga Feeds Supplies', 'trader', 'Nairobi', '+254720556014'),
      ('Athi River Minerals', 'manufacturer', 'Athi River', '+254702113870'),
      ('Wanjiru Mwangi', 'farmer', 'Kiambu', '+254790334221'),
      ('Premix Africa Ltd', 'importer', 'Nairobi', '+254709662410'),
      ('Ochieng and Sons', 'trader', 'Kisumu', '+254724880093')) v(name, kind, loc, phone) loop
    insert into public.suppliers (branch_id, name, kind, location, phone) values (ngo, mat.name, mat.kind, mat.loc, mat.phone) returning id into s;
    sup := sup || jsonb_build_object(mat.name, s);
  end loop;

  -- deliveries at the gate (gross, tare in kg), accepted by the owner at a KES price per kg (minor units)
  for mat in select * from (values
      (20, 'Kiprono Farmers Group', 'White maize', 40200, 12200, 13.0, 'A', 4000, 'KCA 112B'),
      (19, 'Nakuru Grain Traders', 'Wheat bran', 22100, 9100, 12.1, 'A', 2800, 'KBZ 908T'),
      (18, 'Unga Feeds Supplies', 'Soya cake', 22000, 8000, 10.4, 'A', 6500, 'KDA 331K'),
      (17, 'Mombasa Marine Products', 'Fishmeal', 11500, 6500, 9.6, 'B', 13000, 'KCH 450M'),
      (16, 'Athi River Minerals', 'Limestone', 14000, 4000, 0, 'A', 1200, 'KBX 221A'),
      (15, 'Premix Africa Ltd', 'Layer premix', 4200, 2700, 0, 'A', 32000, 'KDC 019P'),
      (15, 'Premix Africa Ltd', 'Broiler premix', 5700, 2700, 0, 'A', 34000, 'KDC 019P'),
      (14, 'Athi River Minerals', 'Dicalcium phosphate', 6000, 4000, 0, 'A', 9500, 'KBX 221A'),
      (12, 'Kiprono Farmers Group', 'Yellow maize', 26000, 11000, 12.7, 'A', 4100, 'KCA 112B'),
      (10, 'Ochieng and Sons', 'Sunflower cake', 17000, 8000, 10.9, 'A', 4500, 'KCN 778D'),
      (8, 'Wanjiru Mwangi', 'White maize', 12400, 6200, 12.8, 'A', 4100, 'KBT 120S'),
      (6, 'Unga Feeds Supplies', 'Soya cake', 16000, 8000, 10.2, 'A', 6500, 'KDA 331K'),
      (4, 'Kiprono Farmers Group', 'White maize', 30400, 12400, 13.1, 'A', 4000, 'KCA 112B'),
      (2, 'Nakuru Grain Traders', 'Wheat bran', 20000, 10000, 12.0, 'A', 2800, 'KBZ 908T')) v(ago, sname, mname, gross, tare, moist, grade, price, plate) loop
    perform pg_temp.act(u_gate);
    insert into public.deliveries (branch_id, supplier_id, material_id, gross_kg, tare_kg, moisture_pct, grade, vehicle_plate, received_on)
    values (ngo, (sup->>mat.sname)::uuid, (mats->>mat.mname)::uuid, mat.gross, mat.tare, nullif(mat.moist, 0), mat.grade, mat.plate, t - mat.ago)
    returning id into d;
    perform pg_temp.act(u_owner);
    perform public.accept_delivery(d, mat.price, null);
  end loop;
  -- one rejected (wet maize) and one waiting at the gate today
  perform pg_temp.act(u_gate);
  insert into public.deliveries (branch_id, supplier_id, material_id, gross_kg, tare_kg, moisture_pct, grade, vehicle_plate, received_on)
  values (ngo, (sup->>'Nakuru Grain Traders')::uuid, (mats->>'White maize')::uuid, 14600, 12000, 16.4, 'C', 'KBZ 908T', t - 5) returning id into d;
  perform pg_temp.act(u_owner);
  perform public.reject_delivery(d, 'Moisture 16.4% is over the 14% limit');
  perform pg_temp.act(u_gate);
  insert into public.deliveries (branch_id, supplier_id, material_id, gross_kg, tare_kg, moisture_pct, grade, vehicle_plate, received_on)
  values (ngo, (sup->>'Wanjiru Mwangi')::uuid, (mats->>'Yellow maize')::uuid, 13200, 6100, 12.9, 'A', 'KBT 120S', t);

  -- supplier prices and payments
  perform pg_temp.act(u_owner);
  insert into public.supplier_prices (branch_id, supplier_id, material_id, price_per_kg_minor, currency, valid_from)
  values (ngo, (sup->>'Kiprono Farmers Group')::uuid, (mats->>'White maize')::uuid, 4000, 'KES', now() - interval '25 days'),
         (ngo, (sup->>'Unga Feeds Supplies')::uuid, (mats->>'Soya cake')::uuid, 6500, 'KES', now() - interval '25 days'),
         (ngo, (sup->>'Nakuru Grain Traders')::uuid, (mats->>'Wheat bran')::uuid, 2800, 'KES', now() - interval '25 days');
  perform public.pay_supplier((sup->>'Kiprono Farmers Group')::uuid, 50000000, 'bank', 'EFT 20481', null, t - 15);
  perform public.pay_supplier((sup->>'Unga Feeds Supplies')::uuid, 40000000, 'mobile_money', 'M-Pesa QKD81X', null, t - 12);
  perform public.pay_supplier((sup->>'Athi River Minerals')::uuid, 6000000, 'bank', 'EFT 20512', null, t - 9);
  perform public.pay_supplier((sup->>'Mombasa Marine Products')::uuid, 30000000, 'bank', 'EFT 20577', null, t - 3);

  -- recipes (kg per tonne) for four products
  for p in select * from (values
      ('LAYERS MASH PREMIUM', '{"White maize":520,"Wheat bran":120,"Soya cake":160,"Fishmeal":40,"Limestone":120,"Dicalcium phosphate":15,"Layer premix":25}'::jsonb),
      ('BROILER STARTER CRUMBS', '{"White maize":560,"Soya cake":300,"Fishmeal":60,"Limestone":15,"Dicalcium phosphate":20,"Broiler premix":45}'::jsonb),
      ('BROILER FINISHER PELLETS', '{"White maize":600,"Yellow maize":50,"Soya cake":250,"Fishmeal":40,"Limestone":15,"Dicalcium phosphate":15,"Broiler premix":30}'::jsonb),
      ('KIENYEJI PELLETS', '{"Yellow maize":450,"Wheat bran":250,"Sunflower cake":200,"Limestone":75,"Layer premix":25}'::jsonb)) v(imp, lines) loop
    insert into public.recipes (branch_id, product_id, note) values (ngo, (prod->>p.imp)::uuid, 'Standard formula') returning id into r;
    insert into public.recipe_lines (recipe_id, branch_id, material_id, kg_per_tonne)
    select r, ngo, (mats->>k)::uuid, v::numeric from jsonb_each_text(p.lines) e(k, v);
  end loop;

  -- production batches: posted (raw kg out, bags in with a lot number) plus one draft
  perform pg_temp.act(u_op);
  for p in select * from (values ('LAYERS MASH PREMIUM', 400, 11), ('BROILER STARTER CRUMBS', 300, 9),
                                 ('BROILER FINISHER PELLETS', 360, 7), ('KIENYEJI PELLETS', 240, 5),
                                 ('LAYERS MASH PREMIUM', 320, 3), ('BROILER FINISHER PELLETS', 280, 1)) v(imp, bags, ago) loop
    b := public.create_batch(ngo, (prod->>p.imp)::uuid, p.bags,
           (select id from public.recipes where branch_id = ngo and product_id = (prod->>p.imp)::uuid), t - p.ago, null);
    perform public.post_batch(b);
  end loop;
  perform public.create_batch(ngo, (prod->>'BROILER STARTER CRUMBS')::uuid, 300,
    (select id from public.recipes where branch_id = ngo and product_id = (prod->>'BROILER STARTER CRUMBS')::uuid), t, 'Planned for the afternoon shift');

  -- machines, a fault that stops a machine, a service job
  perform pg_temp.act(u_owner);
  for mat in select * from (values
      ('WB-1', 'Weighbridge', 'Gate weighbridge', 180, 40), ('HM-1', 'Hammer mill 1', 'Grinding', 30, 12),
      ('MX-1', 'Mixer 1', 'Mixing', 30, 33), ('PM-1', 'Pellet mill 1', 'Pellet line', 30, 8),
      ('PM-2', 'Pellet mill 2', 'Pellet line', 30, 20), ('CL-1', 'Cooler 1', 'Pellet line', 60, 15),
      ('BG-1', 'Bagging machine', 'Bagging', 30, 6), ('BL-1', 'Boiler', 'Utilities', 90, 50)) v(code, name, area, every, ago) loop
    insert into public.machines (branch_id, code, name, area, service_every_days, last_service_on)
    values (ngo, mat.code, mat.name, mat.area, mat.every, t - mat.ago) returning id into m;
    mach := mach || jsonb_build_object(mat.code, m);
  end loop;
  perform pg_temp.act(u_op);
  f := public.report_fault((mach->>'PM-2')::uuid, 'Die cracked, pellets breaking up. Machine stopped.', 'high', true);
  perform pg_temp.act(u_owner);
  perform public.create_work_order((mach->>'PM-2')::uuid, 'repair', 'Change the die and check the rollers', f, (select staff_id from public.profiles where id = u_mech), t + 1);
  perform public.create_work_order((mach->>'MX-1')::uuid, 'service', 'Monthly service: paddles, chain, grease', null, (select staff_id from public.profiles where id = u_mech), t);
  perform pg_temp.act(u_gate);
  perform public.report_fault((mach->>'WB-1')::uuid, 'Display flickers on the second axle reading', 'low', false);

  -- board messages and logbook
  perform pg_temp.act(u_owner);
  insert into public.site_messages (branch_id, title, body, level, valid_to)
  values (ngo, 'Fire drill Friday 10:00', 'Everyone meets at the assembly point by the gate.', 'info', t + 7),
         (ngo, 'Pellet line 2 locked', 'Die change in progress. Do not start PM-2 until John signs off.', 'warning', t + 1);
  perform public.add_log(ngo, 'production', 'Night shift: 280 bags Broiler Finisher, steam pressure low for 20 min at 02:00.', 'night');
  perform public.add_log(ngo, 'safety', 'No accidents. New ear protection handed out at the hammer mill.', 'day');
  perform public.add_log(ngo, 'gate', 'Wet maize from Nakuru Grain Traders sent back (16.4%).', 'day');

  -- truck to Mogadishu: oldest lots first, makes a draft receipt in Mogadishu
  perform pg_temp.act(u_owner);
  sh := public.ship_to_branch(ngo, mog, 'KDB 456Y', 'Abdirahman Yusuf', '+254711000222', 'WB-2026-1182', 125,
    jsonb_build_array(jsonb_build_object('product_id', prod->>'LAYERS MASH PREMIUM', 'bags', 250),
                      jsonb_build_object('product_id', prod->>'BROILER STARTER CRUMBS', 'bags', 150)),
    'Via Liboi border');

  -- Kenya sales in KES
  perform pg_temp.act(u_nclerk);
  for mat in select * from (values ('Kamau Poultry Farm', '+254722000101', 'Kiambu', 50000000),
                                   ('Thika Agrovet', '+254722000102', 'Thika', 30000000),
                                   ('Mama Njeri Shop', '+254722000103', 'Ngong', 0)) v(name, phone, loc, credit) loop
    c := public.create_customer(ngo, mat.name, mat.phone, mat.loc, nullif(mat.credit, 0), null);
    cust := cust || jsonb_build_object(mat.name, c);
  end loop;
  o := public.create_order(ngo, (cust->>'Kamau Poultry Farm')::uuid, 'whatsapp',
         jsonb_build_array(jsonb_build_object('product_id', prod->>'LAYERS MASH PREMIUM', 'bags', 60)), null);
  perform public.confirm_order(o);
  perform pg_temp.act(u_owner);
  perform public.post_dispatch(o, 'KCB 210L', 'Peter Kamau', '+254700000005', null);
  select id into inv from public.invoices where order_id = o;
  perform public.record_payment((cust->>'Kamau Poultry Farm')::uuid, 15000000, 'mobile_money', inv, 'M-Pesa QJH22A', t - 1);
  perform pg_temp.act(u_nclerk);
  perform public.post_counter_sale(ngo, jsonb_build_array(jsonb_build_object('product_id', prod->>'KIENYEJI PELLETS', 'bags', 12)),
    null, 'mobile_money', 'M-Pesa QJK10P');
  o := public.create_order(ngo, (cust->>'Thika Agrovet')::uuid, 'whatsapp',
         jsonb_build_array(jsonb_build_object('product_id', prod->>'BROILER FINISHER PELLETS', 'bags', 80)), 'Deliver Monday');
  perform pg_temp.act(u_owner);
  insert into public.expenses (branch_id, spent_on, category, description, amount_minor, currency)
  values (ngo, t - 6, 'fuel', 'Diesel for the boiler', 8500000, 'KES'),
         (ngo, t - 2, 'repairs', 'Pellet die PM-2', 12000000, 'KES');

  -- ================= MOGADISHU SALES =================
  -- an earlier truck already received and posted
  perform pg_temp.act(u_store);
  insert into public.receipts (branch_id, truck_plate, from_location, received_on, note)
  values (mog, 'KDA 870C', 'Nairobi mill', t - 21, 'First truck of the month') returning id into r;
  insert into public.receipt_lines (receipt_id, branch_id, product_id, bags_expected, bags_received, cost_per_bag_minor, currency)
  select r, mog, v::uuid, 120, case when k = 'CAMEL PELLETS' then 118 else 120 end, 2600, 'USD' from jsonb_each_text(prod) e(k, v);
  perform public.post_receipt(r);
  perform pg_temp.act(u_clerk);
  for mat in select * from (values ('Hodan Poultry', '+252615000101', 'Hodan', 200000),
                                   ('Bakaara Feed Store', '+252615000102', 'Bakaara market', 300000),
                                   ('Afgooye Camel Farm', '+252615000103', 'Afgooye', 0)) v(name, phone, loc, credit) loop
    c := public.create_customer(mog, mat.name, mat.phone, mat.loc, nullif(mat.credit, 0), null);
    cust := cust || jsonb_build_object(mat.name, c);
  end loop;
  o := public.create_order(mog, (cust->>'Bakaara Feed Store')::uuid, 'whatsapp',
         jsonb_build_array(jsonb_build_object('product_id', prod->>'LAYERS MASH PREMIUM', 'bags', 40),
                           jsonb_build_object('product_id', prod->>'LAYER CHICK MASH', 'bags', 20)), null);
  perform public.confirm_order(o);
  perform public.post_dispatch(o, 'Toyota Dyna SL-2231', 'Cabdi Nuur', '+252615550001', null);
  select id into inv from public.invoices where order_id = o;
  perform pg_temp.act(u_owner);
  perform public.record_payment((cust->>'Bakaara Feed Store')::uuid, 100000, 'mobile_money', inv, 'EVC Plus 88123', t - 1);
  perform pg_temp.act(u_clerk);
  perform public.post_counter_sale(mog, jsonb_build_array(jsonb_build_object('product_id', prod->>'CAMEL PELLETS', 'bags', 10)),
    null, 'cash', null);
  perform public.post_counter_sale(mog, jsonb_build_array(jsonb_build_object('product_id', prod->>'BROILER STARTER CRUMBS', 'bags', 6)),
    null, 'mobile_money', 'EVC Plus 88190');
  o := public.create_order(mog, (cust->>'Hodan Poultry')::uuid, 'link',
         jsonb_build_array(jsonb_build_object('product_id', prod->>'BROILER FINISHER PELLETS', 'bags', 25)), 'Ordered on the order link');
  perform pg_temp.act(u_owner);
  insert into public.expenses (branch_id, spent_on, category, description, amount_minor, currency)
  values (mog, t - 10, 'rent', 'Warehouse rent December', 20000, 'USD'),
         (mog, t - 4, 'transport', 'Tuk-tuk deliveries', 3500, 'USD');

  perform set_config('request.jwt.claims', '', true);
end $demo$;
