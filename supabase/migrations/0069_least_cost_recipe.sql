-- 0069 Least-cost recipe suggestion (roadmap D3, Nairobi mill).
--
-- * materials gain nutrient values per kg (as fed): crude protein %, ME kcal/kg, fat %, fibre %,
--   calcium %, phosphorus %, lysine %, methionine %. All nullable. Materials are a shared
--   catalogue: everyone signed in reads them, only the owner writes (existing policies, audited by
--   the existing materials trigger).
-- * material_costs: the current price per kg of a raw material in one branch, integer minor units
--   with currency. Owner sets it with set_material_cost(); owner, storekeeper and production
--   operator of the branch (and the accountant with the mill tick) read it. Audited.
-- * recipe_nutrient_limits / recipe_material_limits: min/max per nutrient and optional min/max
--   inclusion % per raw material, per recipe. Owner sets them with set_recipe_limits(); read like
--   recipes. Audited.
-- * recipes gain a status: 'approved' (every existing recipe) or 'draft'. A draft is never in use
--   (check), the status only moves draft -> approved through approve_recipe() (owner), and a
--   production batch can never point at a draft recipe (trigger on batches, also on posting).
-- * save_recipe_draft(): owner or production operator saves a suggested mix as the next version,
--   as a draft. The active recipe is never touched.

-- ---------------------------------------------------------------- nutrients
alter table public.materials
  add column if not exists crude_protein_pct numeric(6,3) check (crude_protein_pct between 0 and 100),
  add column if not exists me_kcal_kg numeric(7,1) check (me_kcal_kg between 0 and 10000),
  add column if not exists fat_pct numeric(6,3) check (fat_pct between 0 and 100),
  add column if not exists fibre_pct numeric(6,3) check (fibre_pct between 0 and 100),
  add column if not exists calcium_pct numeric(6,3) check (calcium_pct between 0 and 100),
  add column if not exists phosphorus_pct numeric(6,3) check (phosphorus_pct between 0 and 100),
  add column if not exists lysine_pct numeric(6,3) check (lysine_pct between 0 and 100),
  add column if not exists methionine_pct numeric(6,3) check (methionine_pct between 0 and 100);

-- ---------------------------------------------------------------- current price per kg
create table public.material_costs (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  material_id uuid not null references public.materials(id),
  price_per_kg_minor bigint not null check (price_per_kg_minor >= 0 and price_per_kg_minor <= 100000000),
  currency text not null check (currency in ('USD', 'KES')),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  unique (branch_id, material_id)
);

create or replace function public.set_material_cost(p_branch uuid, p_material uuid, p_price_per_kg_minor bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role(array['owner']::public.app_role[], p_branch);
  if not exists (select 1 from public.branches where id = p_branch and kind = 'mill') then
    raise exception 'prices of raw materials belong to a mill branch' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.materials where id = p_material) then
    raise exception 'material not found' using errcode = 'P0001';
  end if;
  if p_price_per_kg_minor is null then
    delete from public.material_costs where branch_id = p_branch and material_id = p_material;
    return;
  end if;
  if p_price_per_kg_minor < 0 then raise exception 'the price cannot be below zero' using errcode = 'P0001'; end if;
  insert into public.material_costs (branch_id, material_id, price_per_kg_minor, currency)
  values (p_branch, p_material, p_price_per_kg_minor, (select currency from public.branches where id = p_branch))
  on conflict (branch_id, material_id) do update
    set price_per_kg_minor = excluded.price_per_kg_minor, currency = excluded.currency,
        updated_by = auth.uid(), updated_at = now();
end $$;

-- ---------------------------------------------------------------- recipe limits
create table public.recipe_nutrient_limits (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references public.recipes(id) on delete cascade,
  branch_id uuid not null references public.branches(id),
  nutrient text not null check (nutrient in ('crude_protein_pct', 'me_kcal_kg', 'fat_pct', 'fibre_pct',
    'calcium_pct', 'phosphorus_pct', 'lysine_pct', 'methionine_pct')),
  min_value numeric(8,3) check (min_value >= 0),
  max_value numeric(8,3) check (max_value >= 0),
  created_at timestamptz not null default now(),
  check (min_value is not null or max_value is not null),
  check (min_value is null or max_value is null or min_value <= max_value),
  unique (recipe_id, nutrient)
);

create table public.recipe_material_limits (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references public.recipes(id) on delete cascade,
  branch_id uuid not null references public.branches(id),
  material_id uuid not null references public.materials(id),
  min_pct numeric(6,3) check (min_pct between 0 and 100),
  max_pct numeric(6,3) check (max_pct between 0 and 100),
  created_at timestamptz not null default now(),
  check (min_pct is not null or max_pct is not null),
  check (min_pct is null or max_pct is null or min_pct <= max_pct),
  unique (recipe_id, material_id)
);

-- the limits of a recipe live in the recipe's branch
create or replace function public._recipe_limit_branch() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.branch_id <> (select branch_id from public.recipes where id = new.recipe_id) then
    raise exception 'limit branch must match the recipe' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger recipe_limit_branch before insert or update on public.recipe_nutrient_limits
  for each row execute function public._recipe_limit_branch();
create trigger recipe_limit_branch before insert or update on public.recipe_material_limits
  for each row execute function public._recipe_limit_branch();

-- Replace all limits of a recipe. p_nutrients: [{nutrient, min, max}], p_materials:
-- [{material_id, min_pct, max_pct}]. Empty entries (no min and no max) are left out.
create or replace function public.set_recipe_limits(p_recipe uuid, p_nutrients jsonb, p_materials jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_branch uuid;
begin
  select branch_id into v_branch from public.recipes where id = p_recipe for update;
  if v_branch is null then raise exception 'recipe not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner']::public.app_role[], v_branch);
  delete from public.recipe_nutrient_limits where recipe_id = p_recipe;
  delete from public.recipe_material_limits where recipe_id = p_recipe;
  insert into public.recipe_nutrient_limits (recipe_id, branch_id, nutrient, min_value, max_value)
  select p_recipe, v_branch, e ->> 'nutrient', nullif(e ->> 'min', '')::numeric, nullif(e ->> 'max', '')::numeric
  from jsonb_array_elements(coalesce(p_nutrients, '[]'::jsonb)) e
  where nullif(e ->> 'min', '') is not null or nullif(e ->> 'max', '') is not null;
  insert into public.recipe_material_limits (recipe_id, branch_id, material_id, min_pct, max_pct)
  select p_recipe, v_branch, (e ->> 'material_id')::uuid, nullif(e ->> 'min_pct', '')::numeric, nullif(e ->> 'max_pct', '')::numeric
  from jsonb_array_elements(coalesce(p_materials, '[]'::jsonb)) e
  where nullif(e ->> 'min_pct', '') is not null or nullif(e ->> 'max_pct', '') is not null;
end $$;

-- ---------------------------------------------------------------- draft recipes
alter table public.recipes
  add column if not exists status text not null default 'approved' check (status in ('draft', 'approved')),
  add column if not exists approved_by uuid,
  add column if not exists approved_at timestamptz;
alter table public.recipes add constraint recipes_draft_not_in_use check (status = 'approved' or not is_active);

-- the status only changes through approve_recipe()
create or replace function public._recipe_status_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if (new.status is distinct from old.status or new.approved_by is distinct from old.approved_by
      or new.approved_at is distinct from old.approved_at)
     and coalesce(current_setting('henix.deciding', true), '') <> '1' then
    raise exception 'use approve recipe' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger recipes_status_guard before update on public.recipes
  for each row execute function public._recipe_status_guard();

-- a production batch never uses a draft recipe: checked when the batch is made, changed and posted
create or replace function public._batch_recipe_approved() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.recipe_id is not null
     and coalesce((select status from public.recipes where id = new.recipe_id), 'draft') <> 'approved' then
    raise exception 'recipe is a draft: it must be approved before production' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger batches_recipe_approved before insert or update on public.batches
  for each row execute function public._batch_recipe_approved();

-- Save a suggested mix as the next version of p_recipe's product, as a draft (not in use).
-- p_lines: [{material_id, kg_per_tonne}] adding up to 1000 kg (+-1). The limits are copied.
create or replace function public.save_recipe_draft(p_recipe uuid, p_lines jsonb, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v public.recipes; v_id uuid; v_total numeric; v_n int; v_version int;
begin
  select * into v from public.recipes where id = p_recipe;
  if v.id is null then raise exception 'recipe not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner', 'production_operator']::public.app_role[], v.branch_id);
  select count(*), coalesce(sum((e ->> 'kg_per_tonne')::numeric), 0) into v_n, v_total
    from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) e;
  if v_n = 0 then raise exception 'the mix has no materials' using errcode = 'P0001'; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) e
             where (e ->> 'kg_per_tonne')::numeric <= 0 or (e ->> 'kg_per_tonne')::numeric <> round((e ->> 'kg_per_tonne')::numeric, 2)) then
    raise exception 'kg per tonne must be above 0 with at most 2 decimals' using errcode = 'P0001';
  end if;
  if abs(v_total - 1000) > 1 then
    raise exception 'a recipe must add up to 1000 kg per tonne' using errcode = 'P0001';
  end if;
  -- lock the product's versions so two saves at once get different numbers
  perform 1 from public.recipes where branch_id = v.branch_id and product_id = v.product_id for update;
  select coalesce(max(version), 0) + 1 into v_version from public.recipes
   where branch_id = v.branch_id and product_id = v.product_id;
  insert into public.recipes (branch_id, product_id, version, is_active, status, note)
  values (v.branch_id, v.product_id, v_version, false, 'draft',
          coalesce(nullif(trim(coalesce(p_note, '')), ''), 'Cheapest mix suggestion from version ' || v.version))
  returning id into v_id;
  insert into public.recipe_lines (recipe_id, branch_id, material_id, kg_per_tonne)
  select v_id, v.branch_id, (e ->> 'material_id')::uuid, (e ->> 'kg_per_tonne')::numeric
  from jsonb_array_elements(p_lines) e;
  insert into public.recipe_nutrient_limits (recipe_id, branch_id, nutrient, min_value, max_value)
  select v_id, branch_id, nutrient, min_value, max_value from public.recipe_nutrient_limits where recipe_id = p_recipe;
  insert into public.recipe_material_limits (recipe_id, branch_id, material_id, min_pct, max_pct)
  select v_id, branch_id, material_id, min_pct, max_pct from public.recipe_material_limits where recipe_id = p_recipe;
  return v_id;
end $$;

-- The owner approves a draft: it becomes the recipe in use and replaces the old version.
create or replace function public.approve_recipe(p_recipe uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare v public.recipes;
begin
  select * into v from public.recipes where id = p_recipe for update;
  if v.id is null then raise exception 'recipe not found' using errcode = 'P0001'; end if;
  perform public.require_role(array['owner']::public.app_role[], v.branch_id);
  if v.status = 'approved' then return p_recipe; end if;
  if not exists (select 1 from public.recipe_lines where recipe_id = p_recipe) then
    raise exception 'the recipe has no materials' using errcode = 'P0001';
  end if;
  if abs((select sum(kg_per_tonne) from public.recipe_lines where recipe_id = p_recipe) - 1000) > 1 then
    raise exception 'a recipe must add up to 1000 kg per tonne' using errcode = 'P0001';
  end if;
  update public.recipes set is_active = false
   where branch_id = v.branch_id and product_id = v.product_id and id <> p_recipe and is_active;
  perform set_config('henix.deciding', '1', true);
  update public.recipes set status = 'approved', is_active = true, approved_by = auth.uid(), approved_at = now()
   where id = p_recipe;
  perform set_config('henix.deciding', '', true);
  return p_recipe;
end $$;

revoke execute on function public.set_material_cost(uuid, uuid, bigint), public.set_recipe_limits(uuid, jsonb, jsonb),
  public.save_recipe_draft(uuid, jsonb, text), public.approve_recipe(uuid) from public, anon;
grant execute on function public.set_material_cost(uuid, uuid, bigint), public.set_recipe_limits(uuid, jsonb, jsonb),
  public.save_recipe_draft(uuid, jsonb, text), public.approve_recipe(uuid) to authenticated;
revoke execute on function public._recipe_limit_branch(), public._recipe_status_guard(),
  public._batch_recipe_approved() from public, anon, authenticated;

-- ---------------------------------------------------------------- RLS, grants, audit
alter table public.material_costs enable row level security;
alter table public.recipe_nutrient_limits enable row level security;
alter table public.recipe_material_limits enable row level security;

create policy material_costs_read on public.material_costs for select to authenticated using (
  public.auth_can(array['owner','storekeeper','production_operator']::public.app_role[], branch_id)
  or public.auth_accountant_can('mill', branch_id));
create policy recipe_nutrient_limits_read on public.recipe_nutrient_limits for select to authenticated using (
  public.auth_can(array['owner','storekeeper','production_operator']::public.app_role[], branch_id));
create policy recipe_material_limits_read on public.recipe_material_limits for select to authenticated using (
  public.auth_can(array['owner','storekeeper','production_operator']::public.app_role[], branch_id));

-- writes only through the functions above
revoke all on public.material_costs, public.recipe_nutrient_limits, public.recipe_material_limits from anon;
revoke insert, update, delete, truncate on public.material_costs, public.recipe_nutrient_limits,
  public.recipe_material_limits from authenticated;
grant select on public.material_costs, public.recipe_nutrient_limits, public.recipe_material_limits to authenticated;

create trigger audit after insert or update or delete on public.material_costs
  for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.recipe_nutrient_limits
  for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.recipe_material_limits
  for each row execute function public.audit_row();
