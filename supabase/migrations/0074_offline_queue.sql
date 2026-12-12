-- F3: offline counter sales and payments for sellers on weak 3G.
--
-- A sale or payment entered while the phone has no connection is kept on the phone (IndexedDB)
-- with a random key made on the phone, and sent when the connection is back. A weak connection
-- means a send can reach the database while the answer never reaches the phone, so the phone
-- sends again with the same key. The database must do the work once per key and give back the
-- same answer every time after.
--
-- offline_submissions maps (branch, key) to the result (order / payment). The row is written in
-- the same transaction as the sale or payment, so either both exist or neither: a sale that
-- fails (not enough stock, credit blocked) leaves no row, the phone shows it as failed and staff
-- fix it by hand. The table is never pruned (unlike request_keys, which only lives two days):
-- a phone can stay offline for days.
--
-- New functions wrap the existing ones; no existing function or signature changes:
--   post_counter_sale_once(key, branch, lines, customer, method, reference, paid, terms_days, saved_at)
--   record_payment_once(key, customer, amount, method, invoice, reference, paid_on, saved_at)
-- Both call the request-key overloads (0036/0052) with the same key, so a form first sent the
-- normal way and then queued is still done once.
-- The stock rule stays: the database decides when the sale arrives (_counter_sale checks stock
-- under the branch stock lock), never on the phone.

create table public.offline_submissions (
  branch_id uuid not null references public.branches(id),
  key uuid not null,
  kind text not null check (kind in ('counter_sale', 'payment')),
  user_id uuid not null references public.profiles(id),
  order_id uuid references public.orders(id),
  payment_id uuid references public.customer_payments(id),
  result jsonb not null,
  saved_at timestamptz,               -- when the phone saved it (phone clock, for information only)
  created_at timestamptz not null default now(),
  primary key (branch_id, key)
);
create index on public.offline_submissions (branch_id, created_at desc);
alter table public.offline_submissions enable row level security;
create policy offline_submissions_read on public.offline_submissions for select to authenticated
  using (public.auth_can(array['owner','sales_clerk']::public.app_role[], branch_id));
revoke all on public.offline_submissions from public, anon;
revoke insert, update, delete, truncate on public.offline_submissions from authenticated;
grant select on public.offline_submissions to authenticated;

-- Waits for any other call with the same key (a retry racing the first send), then returns the
-- stored result, or null when this call must do the work. A key used by another person or for
-- another kind of record is refused.
create or replace function public._offline_claim(p_branch uuid, p_key uuid, p_kind text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.offline_submissions;
begin
  if p_key is null then raise exception 'the request key is missing' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtextextended('offline:' || p_branch::text || ':' || p_key::text, 0));
  select * into v from public.offline_submissions where branch_id = p_branch and key = p_key;
  if v.key is null then return null; end if;
  if v.kind <> p_kind or v.user_id is distinct from auth.uid() then
    raise exception 'request key reused' using errcode = '42501';
  end if;
  return v.result || jsonb_build_object('replayed', true);
end $$;

create or replace function public.post_counter_sale_once(p_key uuid, p_branch uuid, p_lines jsonb, p_customer uuid,
  p_method public.payment_method, p_reference text, p_paid_minor bigint, p_terms_days integer, p_saved_at timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb; v_open bigint;
begin
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], p_branch);
  v := public._offline_claim(p_branch, p_key, 'counter_sale');
  if v is not null then return v; end if;

  -- through the request-key entry point with the same key: a send that was first tried on the
  -- normal screen (request_keys) is recognised too and not sold twice
  v := public.post_counter_sale(p_branch, p_lines, p_customer, p_method, p_reference, p_key, p_paid_minor);
  -- money left on the invoice: when the rest must be paid (same rule as the counter screen)
  if coalesce(p_terms_days, 0) > 0 then
    select open_minor into v_open from public.invoice_status where invoice_id = (v ->> 'invoice_id')::uuid;
    if coalesce(v_open, 0) > 0 then perform public.set_invoice_terms((v ->> 'invoice_id')::uuid, p_terms_days); end if;
  end if;

  insert into public.offline_submissions (branch_id, key, kind, user_id, order_id, payment_id, result, saved_at)
  values (p_branch, p_key, 'counter_sale', auth.uid(), (v ->> 'order_id')::uuid, (v ->> 'payment_id')::uuid, v,
          least(p_saved_at, now()));
  return v || jsonb_build_object('replayed', false);
end $$;

create or replace function public.record_payment_once(p_key uuid, p_customer uuid, p_amount_minor bigint,
  p_method public.payment_method, p_invoice uuid, p_reference text, p_paid_on date, p_saved_at timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb; v_branch uuid; v_id uuid;
begin
  select branch_id into v_branch from public.customers where id = p_customer;
  if v_branch is null then raise exception 'customer not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner','sales_clerk']::public.app_role[], v_branch);
  v := public._offline_claim(v_branch, p_key, 'payment');
  if v is not null then return v; end if;

  v_id := public.record_payment(p_customer, p_amount_minor, p_method, p_invoice, p_reference, p_paid_on, p_key);
  v := jsonb_build_object('payment_id', v_id, 'customer_id', p_customer, 'invoice_id', p_invoice, 'amount_minor', p_amount_minor);
  insert into public.offline_submissions (branch_id, key, kind, user_id, payment_id, result, saved_at)
  values (v_branch, p_key, 'payment', auth.uid(), v_id, v, least(p_saved_at, now()));
  return v || jsonb_build_object('replayed', false);
end $$;

revoke execute on function public._offline_claim(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function
  public.post_counter_sale_once(uuid, uuid, jsonb, uuid, public.payment_method, text, bigint, integer, timestamptz),
  public.record_payment_once(uuid, uuid, bigint, public.payment_method, uuid, text, date, timestamptz)
  from public, anon;
grant execute on function
  public.post_counter_sale_once(uuid, uuid, jsonb, uuid, public.payment_method, text, bigint, integer, timestamptz),
  public.record_payment_once(uuid, uuid, bigint, public.payment_method, uuid, text, date, timestamptz)
  to authenticated;
