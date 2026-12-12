-- Double tap protection (quality pass). Every form that creates money or stock records sends a
-- random request key made when the form was shown. The first call with a key does the work; a
-- second call with the same key (double tap, retry on a weak connection) returns the first result
-- and creates nothing. The original functions stay; these are overloads with p_request.

create table if not exists public.request_keys (
  key uuid primary key,
  kind text not null,
  user_id uuid,
  result jsonb,
  created_at timestamptz not null default now()
);
alter table public.request_keys enable row level security;
revoke all on public.request_keys from public, anon, authenticated;
create index if not exists request_keys_created_at on public.request_keys (created_at);

-- Claims a key. Returns null when this call should do the work, or the stored result of the call
-- that already did it. A concurrent second call waits on the primary key until the first commits.
create or replace function public._claim_request(p_key uuid, p_kind text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.request_keys;
begin
  insert into public.request_keys (key, kind, user_id) values (p_key, p_kind, auth.uid())
  on conflict (key) do nothing;
  if found then return null; end if;
  select * into v from public.request_keys where key = p_key;
  if v.kind <> p_kind or v.user_id is distinct from auth.uid() then
    raise exception 'request key reused' using errcode = '42501';
  end if;
  if v.result is null then raise exception 'this request is still being processed' using errcode = 'P0001'; end if;
  return v.result;
end $$;

create or replace function public._finish_request(p_key uuid, p_result jsonb) returns void
language sql security definer set search_path = public as $$
  update public.request_keys set result = p_result where key = p_key
$$;

create or replace function public.post_counter_sale(p_branch uuid, p_lines jsonb, p_customer uuid,
  p_method public.payment_method, p_reference text, p_request uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if p_request is not null then
    v := public._claim_request(p_request, 'counter_sale');
    if v is not null then return v; end if;
  end if;
  v := public.post_counter_sale(p_branch, p_lines, p_customer, p_method, p_reference);
  if p_request is not null then perform public._finish_request(p_request, v); end if;
  return v;
end $$;

create or replace function public.create_order(p_branch uuid, p_customer uuid, p_channel public.order_channel,
  p_lines jsonb, p_note text, p_request uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v jsonb; v_id uuid;
begin
  if p_request is not null then
    v := public._claim_request(p_request, 'order');
    if v is not null then return (v ->> 'id')::uuid; end if;
  end if;
  v_id := public.create_order(p_branch, p_customer, p_channel, p_lines, p_note);
  if p_request is not null then perform public._finish_request(p_request, jsonb_build_object('id', v_id)); end if;
  return v_id;
end $$;

create or replace function public.record_payment(p_customer uuid, p_amount_minor bigint, p_method public.payment_method,
  p_invoice uuid, p_reference text, p_paid_on date, p_request uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v jsonb; v_id uuid;
begin
  if p_request is not null then
    v := public._claim_request(p_request, 'payment');
    if v is not null then return (v ->> 'id')::uuid; end if;
  end if;
  v_id := public.record_payment(p_customer, p_amount_minor, p_method, p_invoice, p_reference, p_paid_on);
  if p_request is not null then perform public._finish_request(p_request, jsonb_build_object('id', v_id)); end if;
  return v_id;
end $$;

create or replace function public.record_salary_payment(p_staff uuid, p_from date, p_to date, p_gross bigint,
  p_deductions bigint, p_method public.payment_method, p_paid_on date, p_note text, p_request uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v jsonb; v_id uuid;
begin
  if p_request is not null then
    v := public._claim_request(p_request, 'salary_payment');
    if v is not null then return (v ->> 'id')::uuid; end if;
  end if;
  v_id := public.record_salary_payment(p_staff, p_from, p_to, p_gross, p_deductions, p_method, p_paid_on, p_note);
  if p_request is not null then perform public._finish_request(p_request, jsonb_build_object('id', v_id)); end if;
  return v_id;
end $$;

create or replace function public.pay_supplier(p_supplier uuid, p_amount_minor bigint, p_method public.payment_method,
  p_reference text, p_note text, p_paid_on date, p_request uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v jsonb; v_id uuid;
begin
  if p_request is not null then
    v := public._claim_request(p_request, 'supplier_payment');
    if v is not null then return (v ->> 'id')::uuid; end if;
  end if;
  v_id := public.pay_supplier(p_supplier, p_amount_minor, p_method, p_reference, p_note, p_paid_on);
  if p_request is not null then perform public._finish_request(p_request, jsonb_build_object('id', v_id)); end if;
  return v_id;
end $$;

create or replace function public.ship_to_branch(p_from uuid, p_to uuid, p_truck text, p_driver text, p_driver_phone text,
  p_waybill text, p_rate_per_usd numeric, p_lines jsonb, p_note text, p_request uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v jsonb; v_id uuid;
begin
  if p_request is not null then
    v := public._claim_request(p_request, 'shipment');
    if v is not null then return (v ->> 'id')::uuid; end if;
  end if;
  v_id := public.ship_to_branch(p_from, p_to, p_truck, p_driver, p_driver_phone, p_waybill, p_rate_per_usd, p_lines, p_note);
  if p_request is not null then perform public._finish_request(p_request, jsonb_build_object('id', v_id)); end if;
  return v_id;
end $$;

-- the customer's own page (no login): the key is bound to the page, not to a user
create or replace function public.public_customer_order(p_token text, p_lines jsonb, p_details text, p_request uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v jsonb; v_link text;
begin
  if p_request is not null then
    v := public._claim_request(p_request, 'customer_page_order');
    if v is not null then return v ->> 'link'; end if;
  end if;
  v_link := public.public_customer_order(p_token, p_lines, p_details);
  if p_request is not null then perform public._finish_request(p_request, jsonb_build_object('link', v_link)); end if;
  return v_link;
end $$;

-- Expenses are a plain insert: the key is a unique column.
alter table public.expenses add column if not exists request_id uuid unique;

revoke execute on function public._claim_request(uuid, text), public._finish_request(uuid, jsonb) from public, anon, authenticated;
revoke execute on function
  public.post_counter_sale(uuid, jsonb, uuid, public.payment_method, text, uuid),
  public.create_order(uuid, uuid, public.order_channel, jsonb, text, uuid),
  public.record_payment(uuid, bigint, public.payment_method, uuid, text, date, uuid),
  public.record_salary_payment(uuid, date, date, bigint, bigint, public.payment_method, date, text, uuid),
  public.pay_supplier(uuid, bigint, public.payment_method, text, text, date, uuid),
  public.ship_to_branch(uuid, uuid, text, text, text, text, numeric, jsonb, text, uuid),
  public.public_customer_order(text, jsonb, text, uuid)
  from public, anon;
grant execute on function
  public.post_counter_sale(uuid, jsonb, uuid, public.payment_method, text, uuid),
  public.create_order(uuid, uuid, public.order_channel, jsonb, text, uuid),
  public.record_payment(uuid, bigint, public.payment_method, uuid, text, date, uuid),
  public.record_salary_payment(uuid, date, date, bigint, bigint, public.payment_method, date, text, uuid),
  public.pay_supplier(uuid, bigint, public.payment_method, text, text, date, uuid),
  public.ship_to_branch(uuid, uuid, text, text, text, text, numeric, jsonb, text, uuid)
  to authenticated;
grant execute on function public.public_customer_order(text, jsonb, text, uuid) to service_role;

-- old keys are only needed for minutes; the posting functions clean up after a day
create or replace function public._prune_request_keys() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if random() < 0.01 then delete from public.request_keys where created_at < now() - interval '2 days'; end if;
  return null;
end $$;
revoke execute on function public._prune_request_keys() from public, anon, authenticated;
drop trigger if exists request_keys_prune on public.request_keys;
create trigger request_keys_prune after insert on public.request_keys
  for each statement execute function public._prune_request_keys();
