-- Seed for the Henix project: branches, products with bag sizes, USD prices for Mogadishu,
-- reorder levels, and the first owner (staff row + one-time invite link).
-- Product names and prices are sample figures: change them on the Products screen.
insert into public.branches (code, name, kind, currency, whatsapp_number, is_active) values
  ('MOG', 'Mogadishu', 'sales', 'USD', null, true),
  ('NGO', 'Nairobi', 'mill', 'KES', null, false)
on conflict (code) do nothing;

insert into public.products (name, name_so, bag_size_kg, import_name) values
  ('Dairy Meal 70kg', 'Quudka Lo''da 70kg', 70, 'Dairy Meal'),
  ('Dairy Meal 50kg', 'Quudka Lo''da 50kg', 50, 'Dairy Meal'),
  ('Layers Mash 70kg', 'Quudka Digaagga Ukunta 70kg', 70, 'Layers Mash'),
  ('Chick Mash 50kg', 'Quudka Digaagga Yaryar 50kg', 50, 'Chick Mash'),
  ('Growers Mash 70kg', 'Quudka Digaagga Koraya 70kg', 70, 'Growers Mash'),
  ('Broiler Starter 50kg', 'Quudka Digaagga Hilibka (Bilow) 50kg', 50, 'Broiler Starter'),
  ('Broiler Finisher 50kg', 'Quudka Digaagga Hilibka (Dhammaad) 50kg', 50, 'Broiler Finisher'),
  ('Goat and Sheep Pellets 50kg', 'Quudka Riyaha iyo Idaha 50kg', 50, 'Goat Pellets'),
  ('Camel Supplement 50kg', 'Kaabka Geela 50kg', 50, 'Camel Supplement')
on conflict (company_id, import_name, bag_size_kg) do nothing;

insert into public.product_prices (product_id, branch_id, price_minor, currency, valid_from)
select p.id, b.id, v.price, 'USD', now() - interval '1 minute'
from (values ('Dairy Meal', 70, 2600), ('Dairy Meal', 50, 1900), ('Layers Mash', 70, 2800), ('Chick Mash', 50, 2300),
             ('Growers Mash', 70, 2500), ('Broiler Starter', 50, 2400), ('Broiler Finisher', 50, 2300),
             ('Goat Pellets', 50, 1700), ('Camel Supplement', 50, 2000)) v(name, kg, price)
join public.products p on p.import_name = v.name and p.bag_size_kg = v.kg
cross join public.branches b where b.code = 'MOG'
  and not exists (select 1 from public.product_prices x where x.product_id = p.id and x.branch_id = b.id);

insert into public.product_branch_settings (product_id, branch_id, reorder_level_bags)
select p.id, b.id, 30 from public.products p cross join public.branches b where b.code = 'MOG'
on conflict do nothing;

-- First owner. Change the name and phone, then open /invite/<token>.
insert into public.staff (staff_no, full_name, title, branch_id)
select '', 'Owner', 'Owner', id from public.branches where code = 'MOG'
  and not exists (select 1 from public.staff);

insert into public.invites (role, branch_id, staff_id, full_name, expires_at)
select 'owner', null, s.id, s.full_name, now() + interval '7 days'
from public.staff s where not exists (select 1 from public.profiles)
  and not exists (select 1 from public.invites i where i.staff_id = s.id and i.used_at is null)
order by s.staff_no limit 1;

select token as owner_invite_token from public.invites where role = 'owner' and used_at is null order by created_at desc limit 1;
