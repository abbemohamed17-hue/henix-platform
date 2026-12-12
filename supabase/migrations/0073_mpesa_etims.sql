-- 0073 Kenya money and tax links: M-Pesa Paybill (Safaricom Daraja C2B) and KRA eTIMS (OSCU).
--
-- Both are switched OFF in the app until Henix has the accounts (MPESA_ENABLED=1, ETIMS_ENABLED=1).
-- Nothing here sends or receives anything by itself; the tables stay empty while the switches are off.
--
-- 1. M-Pesa Paybill (B1)
--    mpesa_transactions: one row per Paybill payment Safaricom confirms (C2B confirmation callback).
--    Written only by mpesa_receive() with the service key (the webhook route). The transaction id
--    (TransID) is unique, so a callback that Safaricom sends twice is stored once.
--    Auto-match on the account number the customer typed (BillRefNumber):
--      * an invoice number of the branch (INV-NGO-2026-0012, spaces/dashes ignored) that is not
--        cancelled and still has at least this much open -> payment on that invoice
--      * a phone number (07.., 01.., 2547.., +2547..) that belongs to exactly one customer of the
--        branch -> payment on the customer's oldest open invoice if it fits, otherwise on account
--    The payment is made by _record_payment (the same path as record_payment) with method 'mpesa'
--    and reference = TransID, so the 0066 rule "one reference per branch and method" also stops a
--    clerk typing the same M-Pesa code twice. Anything else stays 'unmatched' for the owner, who
--    matches it by hand (mpesa_match) or puts it aside with a reason (mpesa_ignore).
--    The phone in the callback is masked by Safaricom (2547****126); it is stored as given.
-- 2. eTIMS (B3)
--    products get three nullable columns the owner fills in on /products: KRA item classification
--    code (itemClsCd), tax type (A-E) and the item code registered with KRA (itemCd).
--    etims_submissions: one row per KES invoice to report to KRA, queued by etims_queue() (service
--    key, called by the cron when eTIMS is on) for invoices from a start date only, so switching it on
--    never sends old invoices. invc_no is the branch's own running number that KRA asks for.
--    etims_record_result() stores the answer: receipt number, internal data, signature and the
--    QR text for the invoice PDF. A sent row never changes again.
--    Not done here: credit notes to KRA for invoices corrected or cancelled after they were sent.

-- 1. Products: eTIMS codes ---------------------------------------------------------------------
alter table public.products add column if not exists etims_item_class_code text
  check (etims_item_class_code is null or etims_item_class_code ~ '^[0-9]{2,10}$');
alter table public.products add column if not exists etims_tax_type text
  check (etims_tax_type is null or etims_tax_type in ('A', 'B', 'C', 'D', 'E'));
alter table public.products add column if not exists etims_item_code text
  check (etims_item_code is null or etims_item_code ~ '^[A-Za-z0-9]{1,20}$');

-- 2. M-Pesa transactions -----------------------------------------------------------------------
create table if not exists public.mpesa_transactions (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  trans_id text not null unique check (trans_id ~ '^[A-Z0-9]{6,20}$'),
  trans_type text check (trans_type is null or length(trans_type) <= 40),
  amount_minor bigint not null check (amount_minor > 0 and amount_minor <= 1000000000),
  currency text not null default 'KES' check (currency = 'KES'),
  short_code text check (short_code is null or length(short_code) <= 20),
  bill_ref text check (bill_ref is null or length(bill_ref) <= 100),
  msisdn_masked text check (msisdn_masked is null or length(msisdn_masked) <= 80),
  first_name text check (first_name is null or length(first_name) <= 60),
  trans_time timestamptz,
  raw jsonb not null default '{}'::jsonb,
  status text not null default 'unmatched' check (status in ('unmatched', 'matched', 'ignored')),
  customer_id uuid references public.customers(id),
  invoice_id uuid references public.invoices(id),
  payment_id uuid unique references public.customer_payments(id),
  matched_how text check (matched_how is null or matched_how in ('invoice', 'phone', 'hand')),
  note text check (note is null or length(note) <= 300),
  handled_by uuid,
  handled_at timestamptz,
  received_at timestamptz not null default now(),
  check ((status = 'matched') = (payment_id is not null))
);
create index if not exists mpesa_transactions_branch_idx on public.mpesa_transactions (branch_id, received_at desc);
create index if not exists mpesa_transactions_open_idx on public.mpesa_transactions (branch_id) where status = 'unmatched';

alter table public.mpesa_transactions enable row level security;
create policy mpesa_transactions_read on public.mpesa_transactions for select to authenticated
  using (public.auth_can(array['owner']::public.app_role[], branch_id) or public.auth_accountant_can('payments', branch_id));
revoke all on public.mpesa_transactions from anon;
revoke insert, update, delete, truncate on public.mpesa_transactions from authenticated;
grant select on public.mpesa_transactions to authenticated;

-- never deleted; the money facts (id, amount, time, raw) never change, only the match fields
create or replace function public.mpesa_transaction_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'M-Pesa transactions cannot be deleted' using errcode = '42501'; end if;
  if old.status = 'matched'
     or (to_jsonb(new) - array['status', 'customer_id', 'invoice_id', 'payment_id', 'matched_how', 'note', 'handled_by', 'handled_at'])
        <> (to_jsonb(old) - array['status', 'customer_id', 'invoice_id', 'payment_id', 'matched_how', 'note', 'handled_by', 'handled_at']) then
    raise exception 'M-Pesa transactions cannot be edited' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.mpesa_transaction_guard() from public, anon, authenticated;
drop trigger if exists mpesa_transactions_guard on public.mpesa_transactions;
create trigger mpesa_transactions_guard before update or delete on public.mpesa_transactions
  for each row execute function public.mpesa_transaction_guard();
drop trigger if exists audit on public.mpesa_transactions;
create trigger audit after insert or update or delete on public.mpesa_transactions
  for each row execute function public.audit_row();

-- Last 9 digits of a Kenyan number (7XXXXXXXX / 1XXXXXXXX), or null when it does not look like one.
-- Works on 07.., 01.., 2547.., +254 7.., and on numbers the app once stored as +2527.. (Somali default).
-- Mirrors kenyaPhoneKey() in lib/mpesa.ts.
create or replace function public.ke_phone_key(p text) returns text
language sql immutable set search_path = public as $$
  select case when length(d) between 9 and 13 and right(d, 9) ~ '^[17][0-9]{8}$' then right(d, 9) end
    from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') d) x
$$;
revoke execute on function public.ke_phone_key(text) from public, anon;
grant execute on function public.ke_phone_key(text) to authenticated, service_role;

-- What is still open on an invoice (total with corrections minus payments). Internal.
create or replace function public._invoice_open(p_invoice uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select i.total_minor
       + coalesce((select sum(a.amount_minor) from public.invoice_adjustments a where a.invoice_id = i.id), 0)
       - coalesce((select sum(p.amount_minor) from public.customer_payments p where p.invoice_id = i.id), 0)
    from public.invoices i where i.id = p_invoice
$$;
revoke execute on function public._invoice_open(uuid) from public, anon, authenticated;

-- Try to match one unmatched transaction from its account number. Internal (service key path).
create or replace function public._mpesa_auto_match(p_tx uuid) returns text
language plpgsql security definer set search_path = public as $$
declare
  v public.mpesa_transactions;
  v_ref text; v_key text; v_inv public.invoices; v_customer uuid; v_count int; v_invoice uuid; v_pay uuid; v_how text;
begin
  select * into v from public.mpesa_transactions where id = p_tx for update;
  if v.id is null or v.status <> 'unmatched' then return v.status; end if;
  v_ref := upper(regexp_replace(coalesce(v.bill_ref, ''), '[^A-Za-z0-9]', '', 'g'));
  if v_ref = '' then return 'unmatched'; end if;

  if v_ref ~ '^INV' then
    select i.* into v_inv from public.invoices i
     where i.branch_id = v.branch_id and upper(regexp_replace(i.number, '[^A-Za-z0-9]', '', 'g')) = v_ref;
    if v_inv.id is null then
      update public.mpesa_transactions set note = 'No invoice with this number' where id = p_tx;
      return 'unmatched';
    end if;
    if public.invoice_is_void(v_inv.id) then
      update public.mpesa_transactions set note = 'Invoice ' || v_inv.number || ' is cancelled', customer_id = v_inv.customer_id where id = p_tx;
      return 'unmatched';
    end if;
    if public._invoice_open(v_inv.id) < v.amount_minor then
      update public.mpesa_transactions set note = 'More than is open on ' || v_inv.number, customer_id = v_inv.customer_id where id = p_tx;
      return 'unmatched';
    end if;
    v_customer := v_inv.customer_id; v_invoice := v_inv.id; v_how := 'invoice';
  else
    v_key := public.ke_phone_key(v_ref);
    if v_key is null or v_ref !~ '^[0-9]+$' then
      update public.mpesa_transactions set note = 'Account number is not an invoice number or phone' where id = p_tx;
      return 'unmatched';
    end if;
    select count(*), min(c.id::text)::uuid into v_count, v_customer from public.customers c
     where c.branch_id = v.branch_id and not c.is_walk_in and c.is_active and public.ke_phone_key(c.phone) = v_key;
    if v_count <> 1 then
      update public.mpesa_transactions
         set note = case when v_count = 0 then 'No customer with this phone' else 'More than one customer with this phone' end
       where id = p_tx;
      return 'unmatched';
    end if;
    -- the oldest open invoice that this payment fits into; otherwise the money goes on account
    select i.id into v_invoice from public.invoices i
     where i.customer_id = v_customer and i.branch_id = v.branch_id and not public.invoice_is_void(i.id)
       and public._invoice_open(i.id) >= v.amount_minor
       and not exists (select 1 from public.invoices o where o.customer_id = v_customer and o.branch_id = v.branch_id
                         and o.created_at < i.created_at and not public.invoice_is_void(o.id) and public._invoice_open(o.id) > 0)
     order by i.created_at limit 1;
    v_how := 'phone';
  end if;

  begin
    v_pay := public._record_payment(v.branch_id, v_customer, v_invoice, v.amount_minor, 'mpesa'::public.payment_method,
                                    v.trans_id, coalesce((v.trans_time at time zone 'Africa/Nairobi')::date, current_date));
  exception when others then
    update public.mpesa_transactions set note = left('Not recorded: ' || sqlerrm, 300), customer_id = v_customer where id = p_tx;
    return 'unmatched';
  end;
  update public.mpesa_transactions
     set status = 'matched', customer_id = v_customer, invoice_id = v_invoice, payment_id = v_pay,
         matched_how = v_how, note = null, handled_at = now()
   where id = p_tx;
  return 'matched';
end $$;
revoke execute on function public._mpesa_auto_match(uuid) from public, anon, authenticated;

-- Webhook (service key only): store one confirmed payment once, then try to match it.
-- p_tx holds the fields the route parsed (lib/mpesa.ts parseC2B); p_raw the body as Safaricom sent it.
create or replace function public.mpesa_receive(p_branch_code text, p_tx jsonb, p_raw jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_branch public.branches; v_id uuid; v_status text; v_trans text := upper(trim(p_tx ->> 'trans_id'));
begin
  select * into v_branch from public.branches where code = upper(trim(p_branch_code));
  if v_branch.id is null then raise exception 'branch not found' using errcode = 'P0001'; end if;
  if v_branch.currency <> 'KES' then raise exception 'M-Pesa is for a KES branch' using errcode = 'P0001'; end if;
  insert into public.mpesa_transactions (branch_id, trans_id, trans_type, amount_minor, short_code, bill_ref,
                                         msisdn_masked, first_name, trans_time, raw)
  values (v_branch.id, v_trans, left(p_tx ->> 'trans_type', 40), (p_tx ->> 'amount_minor')::bigint,
          left(p_tx ->> 'short_code', 20), left(nullif(trim(p_tx ->> 'bill_ref'), ''), 100),
          left(nullif(trim(p_tx ->> 'msisdn'), ''), 80), left(nullif(trim(p_tx ->> 'first_name'), ''), 60),
          nullif(p_tx ->> 'trans_time', '')::timestamptz, coalesce(p_raw, '{}'::jsonb))
  on conflict (trans_id) do nothing
  returning id into v_id;
  if v_id is null then
    select status into v_status from public.mpesa_transactions where trans_id = v_trans;
    return jsonb_build_object('stored', false, 'status', v_status);
  end if;
  v_status := public._mpesa_auto_match(v_id);
  return jsonb_build_object('stored', true, 'status', v_status);
end $$;
revoke execute on function public.mpesa_receive(text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.mpesa_receive(text, jsonb, jsonb) to service_role;

-- Owner: match an unmatched payment by hand to a customer (and optionally one of their invoices).
create or replace function public.mpesa_match(p_tx uuid, p_customer uuid, p_invoice uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v public.mpesa_transactions; v_pay uuid; v_inv public.invoices;
begin
  select * into v from public.mpesa_transactions where id = p_tx for update;
  if v.id is null then raise exception 'M-Pesa payment not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner']::public.app_role[], v.branch_id);
  if v.status = 'matched' then raise exception 'this M-Pesa payment is already matched' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.customers c where c.id = p_customer and c.branch_id = v.branch_id and not c.is_walk_in) then
    raise exception 'customer not found in this branch' using errcode = 'P0001';
  end if;
  if p_invoice is not null then
    select * into v_inv from public.invoices where id = p_invoice;
    if v_inv.id is null or v_inv.customer_id <> p_customer then raise exception 'invoice belongs to another customer' using errcode = 'P0001'; end if;
    if public._invoice_open(p_invoice) < v.amount_minor then
      raise exception 'the payment is more than is open on %', v_inv.number using errcode = 'P0001';
    end if;
  end if;
  v_pay := public._record_payment(v.branch_id, p_customer, p_invoice, v.amount_minor, 'mpesa'::public.payment_method,
                                  v.trans_id, coalesce((v.trans_time at time zone 'Africa/Nairobi')::date, current_date));
  update public.mpesa_transactions
     set status = 'matched', customer_id = p_customer, invoice_id = p_invoice, payment_id = v_pay,
         matched_how = 'hand', note = null, handled_by = auth.uid(), handled_at = now()
   where id = p_tx;
  return v_pay;
end $$;

-- Owner: put an unmatched payment aside (not ours, refunded by Safaricom, test), or back again.
create or replace function public.mpesa_ignore(p_tx uuid, p_note text, p_ignore boolean default true)
returns void language plpgsql security definer set search_path = public as $$
declare v public.mpesa_transactions;
begin
  select * into v from public.mpesa_transactions where id = p_tx for update;
  if v.id is null then raise exception 'M-Pesa payment not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner']::public.app_role[], v.branch_id);
  if v.status = 'matched' then raise exception 'this M-Pesa payment is already matched' using errcode = 'P0001'; end if;
  if p_ignore and coalesce(trim(p_note), '') = '' then raise exception 'write why this payment is put aside' using errcode = 'P0001'; end if;
  update public.mpesa_transactions
     set status = case when p_ignore then 'ignored' else 'unmatched' end,
         note = case when p_ignore then left(trim(p_note), 300) else null end,
         handled_by = auth.uid(), handled_at = now()
   where id = p_tx;
end $$;
revoke execute on function public.mpesa_match(uuid, uuid, uuid), public.mpesa_ignore(uuid, text, boolean) from public, anon;
grant execute on function public.mpesa_match(uuid, uuid, uuid), public.mpesa_ignore(uuid, text, boolean) to authenticated;

-- 3. eTIMS submissions ---------------------------------------------------------------------------
create table if not exists public.etims_submissions (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  invoice_id uuid not null unique references public.invoices(id),
  invc_no int not null check (invc_no > 0),
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  attempts int not null default 0 check (attempts >= 0),
  last_error text check (last_error is null or length(last_error) <= 500),
  last_tried_at timestamptz,
  payload jsonb,
  response jsonb,
  rcpt_no bigint,            -- curRcptNo: KRA receipt number for this invoice
  total_rcpt_no bigint,      -- totRcptNo
  intrl_data text check (intrl_data is null or length(intrl_data) <= 100),
  rcpt_sign text check (rcpt_sign is null or length(rcpt_sign) <= 100),
  sdc_datetime text check (sdc_datetime is null or length(sdc_datetime) <= 20),
  sdc_id text check (sdc_id is null or length(sdc_id) <= 40),
  mrc_no text check (mrc_no is null or length(mrc_no) <= 40),
  qr_data text check (qr_data is null or length(qr_data) <= 500),
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (branch_id, invc_no)
);
create index if not exists etims_submissions_todo_idx on public.etims_submissions (status, created_at) where status <> 'sent';

alter table public.etims_submissions enable row level security;
create policy etims_submissions_read on public.etims_submissions for select to authenticated using (
  public.auth_can(array['owner','sales_clerk']::public.app_role[], branch_id)
  or public.auth_accountant_can('invoices', branch_id));
revoke all on public.etims_submissions from anon;
revoke insert, update, delete, truncate on public.etims_submissions from authenticated;
grant select on public.etims_submissions to authenticated;

create or replace function public.etims_submission_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'eTIMS submissions cannot be deleted' using errcode = '42501'; end if;
  if old.status = 'sent' or new.invoice_id <> old.invoice_id or new.invc_no <> old.invc_no or new.branch_id <> old.branch_id then
    raise exception 'eTIMS submissions cannot be edited' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.etims_submission_guard() from public, anon, authenticated;
drop trigger if exists etims_submissions_guard on public.etims_submissions;
create trigger etims_submissions_guard before update or delete on public.etims_submissions
  for each row execute function public.etims_submission_guard();
drop trigger if exists audit on public.etims_submissions;
create trigger audit after insert or update or delete on public.etims_submissions
  for each row execute function public.audit_row();

-- Service key (cron): queue every KES invoice of the branch from p_since on that is not cancelled
-- and not queued yet. Numbers follow the invoice order. Returns how many were queued.
create or replace function public.etims_queue(p_branch_code text, p_since date) returns int
language plpgsql security definer set search_path = public as $$
declare v_branch public.branches; v_next int; n int;
begin
  select * into v_branch from public.branches where code = upper(trim(p_branch_code));
  if v_branch.id is null then raise exception 'branch not found' using errcode = 'P0001'; end if;
  if v_branch.currency <> 'KES' then raise exception 'eTIMS is for a KES branch' using errcode = 'P0001'; end if;
  if p_since is null then raise exception 'start date is needed' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtextextended('etims:' || v_branch.id, 0));
  select coalesce(max(invc_no), 0) into v_next from public.etims_submissions where branch_id = v_branch.id;
  insert into public.etims_submissions (branch_id, invoice_id, invc_no)
  select v_branch.id, i.id, v_next + row_number() over (order by i.created_at, i.number)
    from public.invoices i
   where i.branch_id = v_branch.id and i.currency = 'KES' and i.issued_on >= p_since
     and not public.invoice_is_void(i.id)
     and not exists (select 1 from public.etims_submissions s where s.invoice_id = i.id);
  get diagnostics n = row_count;
  return n;
end $$;

-- Service key (cron): store what KRA answered. p_ok = sent with a receipt; otherwise failed + error.
create or replace function public.etims_record_result(p_id uuid, p_ok boolean, p_payload jsonb, p_response jsonb,
  p_error text, p_receipt jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v public.etims_submissions;
begin
  select * into v from public.etims_submissions where id = p_id for update;
  if v.id is null then raise exception 'submission not found' using errcode = 'P0001'; end if;
  if v.status = 'sent' then return; end if;
  if p_ok then
    update public.etims_submissions
       set status = 'sent', attempts = attempts + 1, last_tried_at = now(), last_error = null, sent_at = now(),
           payload = p_payload, response = p_response,
           rcpt_no = nullif(p_receipt ->> 'rcpt_no', '')::bigint, total_rcpt_no = nullif(p_receipt ->> 'total_rcpt_no', '')::bigint,
           intrl_data = left(p_receipt ->> 'intrl_data', 100), rcpt_sign = left(p_receipt ->> 'rcpt_sign', 100),
           sdc_datetime = left(p_receipt ->> 'sdc_datetime', 20), sdc_id = left(p_receipt ->> 'sdc_id', 40),
           mrc_no = left(p_receipt ->> 'mrc_no', 40), qr_data = left(p_receipt ->> 'qr_data', 500)
     where id = p_id;
  else
    update public.etims_submissions
       set status = 'failed', attempts = attempts + 1, last_tried_at = now(),
           last_error = left(coalesce(nullif(trim(p_error), ''), 'unknown error'), 500),
           payload = coalesce(p_payload, payload), response = p_response
     where id = p_id;
  end if;
end $$;
revoke execute on function public.etims_queue(text, date), public.etims_record_result(uuid, boolean, jsonb, jsonb, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.etims_queue(text, date), public.etims_record_result(uuid, boolean, jsonb, jsonb, text, jsonb)
  to service_role;
