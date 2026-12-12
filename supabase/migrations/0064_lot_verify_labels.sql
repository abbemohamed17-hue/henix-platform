-- QR authenticity per finished lot, and bag labels.
--
-- Every finished lot gets a long random public verify token (existing lots are given one here).
-- The QR on a bag label opens /v/<token>: a public page (no login) that says "Genuine Henix feed"
-- with the product, bag size, lot number, production date and best-before date. Nothing else:
-- no stock, prices, costs, customers or other lots (rule 10). Each scan is counted on the lot.
--
-- Additive only: one new column on products (shelf life, default 90 days), one new table,
-- one trigger on finished_lots, one view for label screens, one public function (service role only).

-- ---------------------------------------------------------------- 1. shelf life per product
alter table public.products add column if not exists shelf_life_days int not null default 90;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'products_shelf_life_days_range') then
    alter table public.products add constraint products_shelf_life_days_range
      check (shelf_life_days between 1 and 3650);
  end if;
end $$;

-- ---------------------------------------------------------------- 2. one verify code per lot
create table public.lot_verify_codes (
  lot_id uuid primary key references public.finished_lots(id),
  branch_id uuid not null references public.branches(id),
  token text not null unique default encode(extensions.gen_random_bytes(24), 'hex') check (length(token) >= 40),
  scan_count int not null default 0 check (scan_count >= 0),
  last_scanned_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.lot_verify_codes (branch_id);

-- whoever may read the lot may read its code (finished_lots policies decide: branch, role, active)
alter table public.lot_verify_codes enable row level security;
create policy lot_verify_codes_read on public.lot_verify_codes for select to authenticated using (
  exists (select 1 from public.finished_lots l where l.id = lot_id and l.branch_id = lot_verify_codes.branch_id));
revoke all on public.lot_verify_codes from anon;
revoke insert, update, delete, truncate, trigger, references on public.lot_verify_codes from authenticated, service_role;

-- a new lot gets its code at once, in the same branch
create or replace function public.lot_verify_code_new() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.lot_verify_codes (lot_id, branch_id) values (new.id, new.branch_id)
  on conflict (lot_id) do nothing;
  return new;
end $$;
revoke execute on function public.lot_verify_code_new() from public, anon, authenticated;
create trigger lot_verify_code after insert on public.finished_lots
  for each row execute function public.lot_verify_code_new();

-- backfill: every existing lot gets its own random code
insert into public.lot_verify_codes (lot_id, branch_id)
select l.id, l.branch_id from public.finished_lots l
on conflict (lot_id) do nothing;

-- ---------------------------------------------------------------- 3. the day a lot was made
-- The production batch; for a lot received from the mill, the mill lot's batch (its lot number is the
-- received lot's batch number); otherwise the day the lot came in.
create or replace function public._lot_made_on(p_lot uuid) returns date
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select b.produced_on from public.batches b where b.id = l.batch_id),
    (select b.produced_on from public.finished_lots m join public.batches b on b.id = m.batch_id
      where l.batch_no is not null and m.lot_no = l.batch_no and m.id <> l.id
      order by m.created_at limit 1),
    l.received_on)
  from public.finished_lots l where l.id = p_lot
$$;
revoke execute on function public._lot_made_on(uuid) from public, anon, authenticated;

-- for staff screens: only for a lot of a branch the caller works in
create or replace function public.lot_made_on(p_lot uuid) returns date
language sql stable security definer set search_path = public as $$
  select public._lot_made_on(l.id) from public.finished_lots l
   where l.id = p_lot and public.auth_in_branch(l.branch_id)
$$;
revoke execute on function public.lot_made_on(uuid) from public, anon;
grant execute on function public.lot_made_on(uuid) to authenticated;

-- What a label prints. security_invoker: the finished_lots and lot_verify_codes policies decide the rows.
create view public.lot_labels with (security_invoker = true) as
select l.id as lot_id, l.branch_id, l.lot_no, l.product_id, p.name as product, p.name_so as product_so, p.bag_size_kg,
       p.shelf_life_days, v.token, v.scan_count, v.last_scanned_at,
       public.lot_made_on(l.id) as produced_on,
       public.lot_made_on(l.id) + p.shelf_life_days as best_before
from public.finished_lots l
join public.products p on p.id = l.product_id
join public.lot_verify_codes v on v.lot_id = l.id;
revoke all on public.lot_labels from anon;
revoke insert, update, delete, truncate, trigger, references on public.lot_labels from authenticated, service_role;

-- ---------------------------------------------------------------- 4. the public check
-- Called by the /v/<token> page with the service role. Rate limited per IP. Returns
--   {"state":"limited"}                       too many checks from this address
--   {"state":"unknown"}                       not a Henix code
--   {"state":"genuine", "product", "product_so", "bag_size_kg", "lot_no", "produced_on", "best_before"}
-- and counts the scan on the lot.
create or replace function public.verify_lot(p_token text, p_ip text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_code public.lot_verify_codes; v_lot public.finished_lots; v_prod public.products; v_made date;
begin
  if not public.rate_limit_hit('verify-ip:' || coalesce(nullif(trim(p_ip), ''), 'unknown'), 60, 600) then
    return jsonb_build_object('state', 'limited');
  end if;
  if p_token is null or length(p_token) < 40 or length(p_token) > 200 then
    return jsonb_build_object('state', 'unknown');
  end if;
  select * into v_code from public.lot_verify_codes where token = p_token for update;
  if v_code.lot_id is null then return jsonb_build_object('state', 'unknown'); end if;
  select * into v_lot from public.finished_lots where id = v_code.lot_id;
  select * into v_prod from public.products where id = v_lot.product_id;

  v_made := public._lot_made_on(v_lot.id);

  update public.lot_verify_codes set scan_count = scan_count + 1, last_scanned_at = now()
   where lot_id = v_code.lot_id;

  return jsonb_build_object(
    'state', 'genuine',
    'product', v_prod.name,
    'product_so', v_prod.name_so,
    'bag_size_kg', v_prod.bag_size_kg,
    'lot_no', v_lot.lot_no,
    'produced_on', v_made,
    'best_before', v_made + coalesce(v_prod.shelf_life_days, 90));
end $$;
revoke execute on function public.verify_lot(text, text) from public, anon, authenticated;
grant execute on function public.verify_lot(text, text) to service_role;
