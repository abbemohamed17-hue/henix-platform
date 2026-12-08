-- Quality and security pass (docs/quality-report.md). Every fix here closes a hole found in pass 2.
-- No table is dropped and no existing row is changed.

-- 1. A stock count may only touch a lot of its own branch and product (rule 1 and 4).
--    Before: a count with lot_id of another branch or product moved that lot's stock.
create or replace function public.stock_move_lot_guard() returns trigger
language plpgsql set search_path = public as $$
declare v_lot public.finished_lots;
begin
  if new.lot_id is not null then
    select * into v_lot from public.finished_lots where id = new.lot_id;
    if v_lot.branch_id <> new.branch_id or v_lot.product_id is distinct from new.product_id then
      raise exception 'stock move does not match its lot (branch or product)' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists stock_moves_lot_guard on public.stock_moves;
create trigger stock_moves_lot_guard before insert on public.stock_moves
  for each row execute function public.stock_move_lot_guard();

create or replace function public.stock_count_lot_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.lot_id is not null and not exists (
       select 1 from public.finished_lots l
        where l.id = new.lot_id and l.branch_id = new.branch_id and l.product_id = new.product_id) then
    raise exception 'the lot does not belong to this product and branch' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists stock_counts_lot_guard on public.stock_counts;
create trigger stock_counts_lot_guard before insert or update on public.stock_counts
  for each row execute function public.stock_count_lot_guard();

-- 2. Drafts cannot be marked posted by hand. Only the posting functions (which run as the table
--    owner, not as 'authenticated') may set the posted fields.
create or replace function public.receipt_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.status = 'posted' then
    raise exception 'receipt is posted and cannot change' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if current_user in ('authenticated', 'anon')
     and (new.status = 'posted' or new.posted_at is not null or new.posted_by is not null) then
    raise exception 'a receipt is posted only with the Post button' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function public.stock_count_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.posted_at is not null then
    raise exception 'stock count is posted and cannot change' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if current_user in ('authenticated', 'anon') and (new.posted_at is not null or new.system_bags is not null) then
    raise exception 'a stock count is posted only with the Post button' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists receipts_guard on public.receipts;
create trigger receipts_guard before insert or update or delete on public.receipts
  for each row execute function public.receipt_guard();
drop trigger if exists stock_counts_guard on public.stock_counts;
create trigger stock_counts_guard before insert or update or delete on public.stock_counts
  for each row execute function public.stock_count_guard();

-- 3. A revoked order link never comes back. When the old link is revoked, a new token is made.
create or replace function public.order_status_link(p_order uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_o public.orders; v_token text;
begin
  select * into v_o from public.orders where id = p_order;
  if v_o.id is null then raise exception 'order not found'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_o.branch_id);
  select token into v_token from public.order_links
   where order_id = p_order and revoked_at is null and expires_at > now();
  if v_token is not null then return v_token; end if;
  -- expired (not revoked): renew it
  update public.order_links set expires_at = now() + interval '30 days'
   where order_id = p_order and revoked_at is null returning token into v_token;
  if v_token is not null then return v_token; end if;
  -- revoked: same row (order_id is unique) but a brand-new token, so the leaked one stays dead
  update public.order_links
     set token = encode(extensions.gen_random_bytes(32), 'hex'), revoked_at = null, expires_at = now() + interval '30 days'
   where order_id = p_order returning token into v_token;
  if v_token is not null then return v_token; end if;
  insert into public.order_links (branch_id, created_by_staff_id, customer_id, order_id, expires_at)
  values (v_o.branch_id, v_o.sold_by_staff_id, v_o.customer_id, p_order, now() + interval '30 days')
  returning token into v_token;
  return v_token;
end $$;

-- 4. Public orders never reveal a stored customer's name. The name typed on the public form is
--    kept on the order and shown on the link instead. An anonymous order whose phone matches a
--    known customer is still filed under that customer (one customer per phone, as before) but
--    staff see a warning in the note before they confirm it.
alter table public.orders add column if not exists public_name text
  check (public_name is null or length(public_name) <= 120);

create or replace function public._public_order(p_order uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'number', o.number, 'status', o.status, 'ordered_at', o.ordered_at, 'currency', o.currency,
    'customer_name', coalesce(o.public_name, c.name),
    'total_minor', public.order_total(o.id),
    'lines', coalesce((select jsonb_agg(jsonb_build_object(
        'name', p.name, 'name_so', p.name_so, 'bag_size_kg', p.bag_size_kg,
        'bags', ol.bags, 'unit_price_minor', ol.unit_price_minor) order by p.name)
      from public.order_lines ol join public.products p on p.id = ol.product_id
      where ol.order_id = o.id), '[]'::jsonb))
  from public.orders o join public.customers c on c.id = o.customer_id
  where o.id = p_order
$$;

create or replace function public.public_submit_order(p_token text, p_name text, p_phone text, p_lines jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_link public.order_links; v_customer uuid; v_order uuid; v_phone text; v_matched boolean := false;
        v_name text := left(trim(coalesce(p_name, '')), 120);
begin
  select * into v_link from public.order_links where token = p_token for update;
  if v_link.id is null or v_link.revoked_at is not null or v_link.expires_at <= now() then
    raise exception 'link expired' using errcode = 'P0001';
  end if;
  if v_link.order_id is not null then raise exception 'this link has already been used' using errcode = 'P0001'; end if;
  if v_name = '' or coalesce(trim(p_phone), '') = '' then
    raise exception 'name and phone are required' using errcode = 'P0001';
  end if;
  if length(p_phone) > 40 then raise exception 'phone number is too long' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'the basket is empty' using errcode = 'P0001';
  end if;
  if jsonb_array_length(p_lines) > 30 then raise exception 'too many lines' using errcode = 'P0001'; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l
             where coalesce(l ->> 'bags', '0') !~ '^[0-9]+$' or (l ->> 'bags')::int > 5000
                or coalesce(l ->> 'product_id', '') !~ '^[0-9a-f-]{36}$') then
    raise exception 'bags must be a whole number' using errcode = 'P0001';
  end if;
  v_phone := public.normalize_phone(p_phone);

  v_customer := v_link.customer_id;
  if v_customer is null then
    select id into v_customer from public.customers
     where branch_id = v_link.branch_id and not is_walk_in
       and public.normalize_phone(phone) = v_phone
     order by created_at limit 1;
    v_matched := v_customer is not null;
  end if;
  if v_customer is null then
    insert into public.customers (branch_id, name, phone) values (v_link.branch_id, v_name, v_phone)
    returning id into v_customer;
  end if;

  v_order := public._create_order(v_link.branch_id, v_customer, 'link', p_lines,
                                  case when v_matched
                                       then 'CHECK: ordered without login; the phone matches this customer. '
                                       else '' end
                                  || 'Order link. Name given: ' || v_name || ', phone: ' || v_phone,
                                  v_link.created_by_staff_id, null);
  update public.orders set public_name = v_name where id = v_order;
  update public.order_links set order_id = v_order, customer_id = v_customer,
         expires_at = greatest(expires_at, now() + interval '30 days')
   where id = v_link.id;
  return public._public_order(v_order);
end $$;

-- 5. Customer pages expire 365 days after staff made or renewed them (rule 10: links expire).
create or replace function public.public_customer_page(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v public.customers; b public.branches; pg public.customer_pages;
begin
  if p_token is null or length(p_token) < 40 then return null; end if;
  select * into pg from public.customer_pages where token = p_token and created_at > now() - interval '365 days';
  if pg.customer_id is null then return null; end if;
  select * into v from public.customers where id = pg.customer_id and is_active;
  if v.id is null then return null; end if;
  select * into b from public.branches where id = v.branch_id and is_active;
  if b.id is null then return null; end if;
  return jsonb_build_object(
    'customer', jsonb_build_object('name', v.name, 'phone', v.phone, 'location', v.location,
                                   'whatsapp_confirmed', v.whatsapp_confirmed_at is not null),
    'branch', jsonb_build_object('code', b.code, 'name', b.name, 'currency', b.currency, 'address', b.address,
                                 'phone', b.phone, 'whatsapp', case when b.whatsapp_enabled then b.whatsapp_number end),
    'products', public._shop_products(b.id),
    'orders', coalesce((
      select jsonb_agg(jsonb_build_object('number', o.number, 'status', o.status, 'ordered_at', o.ordered_at,
                                          'currency', o.currency, 'total_minor', public.order_total(o.id),
                                          'link', (select l.token from public.order_links l
                                                    where l.order_id = o.id and l.expires_at > now() and l.revoked_at is null
                                                    order by l.created_at desc limit 1))
                       order by o.ordered_at desc)
      from (select * from public.orders o2
             where o2.customer_id = v.id
               and (pg.trusted or exists (select 1 from public.order_links l2
                                           where l2.order_id = o2.id and l2.from_customer_page))
             order by o2.ordered_at desc limit 30) o), '[]'::jsonb));
end $$;

create or replace function public.public_customer_order(p_token text, p_lines jsonb, p_details text) returns text
language plpgsql security definer set search_path = public as $$
declare v public.customers; v_staff uuid; v_link text; v_order uuid;
begin
  select c.* into v from public.customer_pages pg join public.customers c on c.id = pg.customer_id
   where pg.token = p_token and length(p_token) >= 40 and c.is_active
     and pg.created_at > now() - interval '365 days';
  if v.id is null then raise exception 'link expired' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'the basket is empty' using errcode = 'P0001';
  end if;
  if jsonb_array_length(p_lines) > 30 then raise exception 'too many lines' using errcode = 'P0001'; end if;
  if length(coalesce(p_details, '')) > 1000 then raise exception 'the note is too long' using errcode = 'P0001'; end if;

  select s.id into v_staff from public.staff s join public.profiles pr on pr.staff_id = s.id
   where s.branch_id = v.branch_id and s.is_active and pr.is_active and pr.role in ('sales_clerk', 'owner')
   order by (pr.role = 'sales_clerk') desc, s.created_at limit 1;
  if v_staff is null then
    select s.id into v_staff from public.staff s join public.profiles pr on pr.staff_id = s.id
     where s.is_active and pr.is_active and pr.role = 'owner' order by s.created_at limit 1;
  end if;
  if v_staff is null then raise exception 'the shop is not open yet' using errcode = 'P0001'; end if;

  insert into public.order_links (branch_id, customer_id, created_by_staff_id, expires_at, created_by, from_customer_page)
  values (v.branch_id, v.id, v_staff, now() + interval '1 hour', null, true)
  returning token into v_link;
  perform public.public_submit_order(v_link, v.name, coalesce(v.phone, '-'), p_lines);
  select order_id into v_order from public.order_links where token = v_link;
  update public.orders set note = coalesce(note, '') || E'\nCustomer page order'
         || case when coalesce(trim(p_details), '') <> '' then ': ' || trim(p_details) else '' end
   where id = v_order;
  return v_link;
end $$;

-- an expired page is renewed when staff open "send page" again
create or replace function public.make_customer_page(p_customer uuid, p_renew boolean default false) returns text
language plpgsql security definer set search_path = public as $$
declare v public.customers; v_token text; v_created timestamptz;
begin
  select * into v from public.customers where id = p_customer for update;
  if v.id is null then raise exception 'customer not found'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v.branch_id);
  if v.is_walk_in then raise exception 'walk-in customers have no page' using errcode = 'P0001'; end if;
  select token, created_at into v_token, v_created from public.customer_pages where customer_id = v.id;
  if v_token is null or p_renew or v_created <= now() - interval '365 days' then
    insert into public.customer_pages (customer_id, branch_id, token, trusted)
    values (v.id, v.branch_id, public._new_page_token(), true)
    on conflict (customer_id) do update set token = excluded.token, trusted = true, created_at = now()
    returning token into v_token;
  end if;
  update public.customers set link_requested_at = null where id = v.id;
  return v_token;
end $$;

-- 6. Payments: never against a cancelled invoice; "paid" uses the corrected total; no future date.
create or replace function public._record_payment(p_branch uuid, p_customer uuid, p_invoice uuid, p_amount bigint,
  p_method public.payment_method, p_reference text, p_paid_on date) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_currency text; v_inv public.invoices;
begin
  select currency into v_currency from public.branches where id = p_branch;
  if not exists (select 1 from public.customers where id = p_customer and branch_id = p_branch) then
    raise exception 'customer not found in this branch';
  end if;
  if p_amount is null or p_amount <= 0 then raise exception 'amount must be more than zero'; end if;
  if p_paid_on is not null and p_paid_on > current_date + 1 then
    raise exception 'the payment date is in the future' using errcode = 'P0001';
  end if;
  if p_invoice is not null then
    select * into v_inv from public.invoices where id = p_invoice;
    if v_inv.customer_id <> p_customer then raise exception 'invoice belongs to another customer'; end if;
    if public.invoice_is_void(p_invoice) then
      raise exception 'this invoice is cancelled' using errcode = 'P0001';
    end if;
  end if;

  insert into public.customer_payments (branch_id, number, customer_id, invoice_id, amount_minor, currency,
                                        method, reference, paid_on)
  values (p_branch, public.next_doc_number(p_branch, 'PAY'), p_customer, p_invoice, p_amount, v_currency,
          p_method, nullif(left(trim(p_reference), 200), ''), coalesce(p_paid_on, current_date))
  returning id into v_id;

  if p_invoice is not null and (select coalesce(sum(amount_minor), 0) from public.customer_payments
                                where invoice_id = p_invoice) >= public.invoice_total(p_invoice) then
    update public.orders set status = 'paid'
     where id = v_inv.order_id and status in ('loaded', 'delivered');
  end if;
  return v_id;
end $$;

-- 7. Helpers that take any id now answer only for rows of the caller's branch. They stay
--    executable because views call them as the logged-in user. Inside the public-page functions
--    (service role, no user) auth.uid() is null and they answer as before.
create or replace function public.order_total(p_order uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(sum(bags::bigint * unit_price_minor), 0)::bigint from public.order_lines
   where order_id = p_order and (auth.uid() is null or public.auth_in_branch(branch_id))
$$;
create or replace function public.invoice_total(p_invoice uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select i.total_minor + coalesce((select sum(a.amount_minor) from public.invoice_adjustments a where a.invoice_id = i.id), 0)
  from public.invoices i where i.id = p_invoice and (auth.uid() is null or public.auth_in_branch(i.branch_id))
$$;
create or replace function public.invoice_is_void(p_invoice uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.invoice_adjustments a where a.invoice_id = p_invoice and a.kind = 'void'
                   and (auth.uid() is null or public.auth_in_branch(a.branch_id)))
$$;

-- 8. Deliveries: only the roles that plan runs (owner, storekeeper, sales clerk) start them and
--    record proof of delivery.
create or replace function public.start_delivery_run(p_run uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v public.delivery_runs;
begin
  select * into v from public.delivery_runs where id = p_run for update;
  if v.id is null or not public.auth_fleet(v.branch_id) then
    raise exception 'not allowed' using errcode = '42501'; end if;
  if v.status <> 'planned' then raise exception 'the run has already left' using errcode = 'P0001'; end if;
  update public.delivery_runs set status = 'on_the_way', started_at = now() where id = p_run;
end $$;

create or replace function public.close_delivery_stop(p_stop uuid, p_ok boolean, p_received_by text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare s public.delivery_stops; v_run public.delivery_runs;
begin
  select * into s from public.delivery_stops where id = p_stop for update;
  if s.id is null or not public.auth_fleet(s.branch_id) then
    raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v_run from public.delivery_runs where id = s.run_id;
  if v_run.status = 'planned' then raise exception 'start the run first' using errcode = 'P0001'; end if;
  if s.status <> 'pending' then raise exception 'this stop is already closed' using errcode = 'P0001'; end if;
  if p_ok and coalesce(trim(p_received_by), '') = '' then raise exception 'write who received the goods' using errcode = 'P0001'; end if;
  if not p_ok and coalesce(trim(p_note), '') = '' then raise exception 'write why it was not delivered' using errcode = 'P0001'; end if;
  update public.delivery_stops set status = case when p_ok then 'delivered' else 'failed' end,
         received_by = nullif(left(trim(coalesce(p_received_by, '')), 120), ''),
         note = nullif(left(trim(coalesce(p_note, '')), 1000), ''),
         closed_at = now(), closed_by = auth.uid()
   where id = p_stop;
  if not exists (select 1 from public.delivery_stops where run_id = s.run_id and status = 'pending') then
    update public.delivery_runs set status = 'done', finished_at = now() where id = s.run_id;
  end if;
end $$;

-- 9. An invite for a staff row that has since been deactivated cannot be used.
create or replace function public.accept_invite(p_token text, p_user_id uuid, p_phone text, p_email text,
  p_locale public.app_locale default 'so') returns uuid
language plpgsql security definer set search_path = public as $$
declare v_inv public.invites; v_staff public.staff;
begin
  select * into v_inv from public.invites where token = p_token for update;
  if v_inv.id is null then raise exception 'invite not found'; end if;
  if v_inv.used_at is not null then raise exception 'invite already used'; end if;
  if v_inv.revoked_at is not null or v_inv.expires_at <= now() then raise exception 'invite expired'; end if;

  if v_inv.staff_id is not null then
    select * into v_staff from public.staff where id = v_inv.staff_id;
    if not v_staff.is_active then raise exception 'invite expired'; end if;
  end if;

  insert into public.profiles (id, staff_id, full_name, phone, email, role, branch_id, locale)
  values (p_user_id, v_inv.staff_id, coalesce(v_staff.full_name, v_inv.full_name, ''),
          coalesce(p_phone, v_staff.phone), coalesce(p_email, v_inv.email, v_staff.email),
          v_inv.role, v_inv.branch_id, coalesce(p_locale, 'so'));

  if v_inv.role = 'accountant' then
    insert into public.profile_permissions (profile_id, permission)
    select p_user_id, unnest(v_inv.permissions) on conflict do nothing;
  end if;

  update public.invites set used_at = now(), used_by = p_user_id where id = v_inv.id;
  return p_user_id;
end $$;

-- 10. HR cannot set their own salary (the owner can). Recording own pay was already blocked.
drop policy if exists salaries_write on public.salaries;
create policy salaries_write on public.salaries for insert to authenticated
  with check (public.auth_hr(branch_id) and (not public.auth_is_me(staff_id) or public.auth_role() = 'owner'));

-- 11. A staff document's file path is fixed when it is uploaded; the download route trusts it.
create or replace function public.staff_document_path_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.storage_path is distinct from old.storage_path then
    raise exception 'the file of a document cannot be changed' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists staff_documents_path_guard on public.staff_documents;
create trigger staff_documents_path_guard before update on public.staff_documents
  for each row execute function public.staff_document_path_guard();

-- 12. audit_log and the money/stock history tables are append-only for everyone, also against
--     TRUNCATE (which ignores row triggers and RLS).
drop trigger if exists audit_log_append_only on public.audit_log;
create trigger audit_log_append_only before update or delete on public.audit_log
  for each row execute function public.forbid_change();
do $$
declare t text;
begin
  foreach t in array array['audit_log', 'customer_payments', 'dispatch_lines', 'invoice_adjustments',
                           'supplier_payments', 'shipments', 'shipment_lines', 'salary_payments', 'salaries',
                           'stock_handlers', 'waste_records', 'log_entries', 'invoices'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_no_truncate', t);
    execute format('create trigger %I before truncate on public.%I for each statement execute function public.forbid_change()',
                   t || '_no_truncate', t);
  end loop;
end $$;

-- 13. Least privilege on tables: the anon role reads public data only through checked functions,
--     and nobody but the owner may TRUNCATE, add triggers or references.
revoke all on all tables in schema public from anon;
revoke truncate, trigger, references on all tables in schema public from authenticated;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke truncate, trigger, references on tables from authenticated;
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke truncate, trigger, references on tables from authenticated;
alter default privileges in schema public revoke execute on functions from anon, public;
alter default privileges for role postgres in schema public revoke execute on functions from anon, public;

-- 14. Audit the tables that hold stock lots, page tokens and document numbers (rule 8).
do $$
declare t text;
begin
  foreach t in array array['finished_lots', 'customer_pages', 'doc_numbers', 'import_batches'] loop
    if not exists (select 1 from pg_trigger where tgrelid = ('public.' || t)::regclass and tgname = 'audit') then
      execute format('create trigger audit after insert or update or delete on public.%I
                      for each row execute function public.audit_row()', t);
    end if;
  end loop;
end $$;

-- 15. New functions in this file: nobody but the roles that need them may call them.
revoke execute on function public.stock_move_lot_guard(), public.stock_count_lot_guard(),
  public.staff_document_path_guard() from public, anon, authenticated;
revoke execute on function public.order_total(uuid), public.invoice_total(uuid), public.invoice_is_void(uuid) from public, anon;
