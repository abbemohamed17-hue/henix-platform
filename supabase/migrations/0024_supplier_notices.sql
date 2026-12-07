-- A supplier announces a delivery from their signed link (e.g. 500 bags of maize, truck KDA 123X).
-- The gate sees it, weighs and counts the truck, and records the delivery from the notice.
create table public.supplier_notices (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  supplier_id uuid not null references public.suppliers(id),
  material_id uuid not null references public.materials(id),
  bags int check (bags > 0),
  qty_kg int check (qty_kg > 0),
  vehicle_plate text,
  driver_phone text,
  expected_on date not null default current_date,
  note text,
  status text not null default 'announced' check (status in ('announced', 'received', 'cancelled')),
  delivery_id uuid references public.deliveries(id),
  closed_by uuid,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  check (bags is not null or qty_kg is not null)
);
create index on public.supplier_notices (branch_id, status, expected_on);
alter table public.supplier_notices enable row level security;
create policy supplier_notices_read on public.supplier_notices for select to authenticated using (
  public.auth_can(array['owner','storekeeper','gate_clerk','production_operator']::public.app_role[], branch_id)
  or public.auth_accountant_can('mill', branch_id));
-- No insert/update/delete policies: writes only through the functions below.

-- Called by the server for a verified supplier link (service role only).
create or replace function public.supplier_announce(p_supplier uuid, p_material uuid, p_bags int, p_kg int,
  p_plate text, p_driver_phone text, p_expected date, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_branch uuid; v_id uuid; v_open int;
begin
  select branch_id into v_branch from public.suppliers where id = p_supplier and is_active;
  if v_branch is null then raise exception 'supplier not found'; end if;
  if not exists (select 1 from public.materials where id = p_material and is_active) then raise exception 'material not found'; end if;
  if coalesce(p_bags, 0) <= 0 and coalesce(p_kg, 0) <= 0 then raise exception 'give bags or kg'; end if;
  if coalesce(p_bags, 0) > 100000 or coalesce(p_kg, 0) > 200000000 then raise exception 'quantity too large'; end if;
  if p_expected is not null and (p_expected < current_date - 1 or p_expected > current_date + 60) then raise exception 'date out of range'; end if;
  select count(*) into v_open from public.supplier_notices where supplier_id = p_supplier and status = 'announced';
  if v_open >= 20 then raise exception 'too many open notices'; end if;
  insert into public.supplier_notices (branch_id, supplier_id, material_id, bags, qty_kg, vehicle_plate, driver_phone, expected_on, note)
  values (v_branch, p_supplier, p_material, nullif(p_bags, 0), nullif(p_kg, 0),
    left(nullif(trim(coalesce(p_plate, '')), ''), 20), left(nullif(trim(coalesce(p_driver_phone, '')), ''), 20),
    coalesce(p_expected, current_date), left(nullif(trim(coalesce(p_note, '')), ''), 300))
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.supplier_announce(uuid, uuid, int, int, text, text, date, text) from public, anon, authenticated;
grant execute on function public.supplier_announce(uuid, uuid, int, int, text, text, date, text) to service_role;

-- The gate closes a notice: received (linked to the delivery it recorded) or cancelled.
create or replace function public.close_notice(p_notice uuid, p_delivery uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare n public.supplier_notices;
begin
  select * into n from public.supplier_notices where id = p_notice for update;
  if n.id is null then raise exception 'notice not found'; end if;
  if not public.auth_can(array['owner','storekeeper','gate_clerk']::public.app_role[], n.branch_id) then raise exception 'not allowed'; end if;
  if n.status <> 'announced' then raise exception 'notice already closed'; end if;
  if p_status not in ('received', 'cancelled') then raise exception 'bad status'; end if;
  if p_status = 'received' and not exists (
    select 1 from public.deliveries where id = p_delivery and supplier_id = n.supplier_id and branch_id = n.branch_id) then
    raise exception 'delivery does not match the notice';
  end if;
  update public.supplier_notices set status = p_status, delivery_id = case when p_status = 'received' then p_delivery end,
    closed_by = auth.uid(), closed_at = now() where id = p_notice;
end $$;
revoke all on function public.close_notice(uuid, uuid, text) from public, anon;
grant execute on function public.close_notice(uuid, uuid, text) to authenticated;
