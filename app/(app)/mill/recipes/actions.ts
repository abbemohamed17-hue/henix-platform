"use server";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { NUTRIENT_KEYS } from "@/lib/lcf";
import { loadOptimizer } from "@/lib/lcf-data";
import { toMinor } from "@/lib/money";
import { ctx, type Role } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const uuid = (v: string) => (/^[0-9a-f-]{36}$/i.test(v) ? v : null);

/** "12.5" or "12,5" -> 12.5; "" -> null; anything else -> NaN. */
function dec(v: FormDataEntryValue | null): number | null {
  const s = String(v ?? "").trim().replace(",", ".");
  if (s === "") return null;
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : Number.NaN;
}

async function millAction(roles: Role[]) {
  const c = await ctx({ roles });
  if (c.me.branch.kind !== "mill") back("/", "err", "Pick the mill branch first.");
  return c;
}

const optimizePath = (id: string, stock: boolean) => `/mill/recipes/${id}/optimize${stock ? "?stock=1" : ""}`;

export async function saveRecipeLimits(f: FormData) {
  const { t } = await millAction(["owner"]);
  const recipe = uuid(str(f, "recipe_id"));
  if (!recipe) back("/mill/recipes", "err", "Recipe not found.");
  const path = optimizePath(recipe, str(f, "stock") === "1");
  const nutrients = [];
  for (const k of NUTRIENT_KEYS) {
    const min = dec(f.get(`min_${k}`));
    const max = dec(f.get(`max_${k}`));
    if (Number.isNaN(min) || Number.isNaN(max)) back(path, "err", "Limits must be numbers, for example 18 or 2.5.");
    if (min !== null && max !== null && min > max) back(path, "err", "A minimum cannot be above its maximum.");
    if (min !== null || max !== null) nutrients.push({ nutrient: k, min, max });
  }
  const ids = f.getAll("lim_material_id").map(String);
  const mins = f.getAll("lim_min");
  const maxs = f.getAll("lim_max");
  const materials = [];
  for (let i = 0; i < ids.length; i++) {
    const min = dec(mins[i] ?? null);
    const max = dec(maxs[i] ?? null);
    if (!uuid(ids[i])) continue;
    if (Number.isNaN(min) || Number.isNaN(max) || (min ?? 0) > 100 || (max ?? 0) > 100) back(path, "err", "Inclusion limits are a % from 0 to 100.");
    if (min !== null && max !== null && min > max) back(path, "err", "A minimum % cannot be above its maximum.");
    if (min !== null || max !== null) materials.push({ material_id: ids[i], min_pct: min, max_pct: max });
  }
  const sb = await supabaseServer();
  const { error } = await sb.rpc("set_recipe_limits", { p_recipe: recipe, p_nutrients: nutrients, p_materials: materials });
  if (error) back(path, "err", dbError(t, error.message));
  revalidatePath(`/mill/recipes/${recipe}/optimize`);
  back(path, "ok", "Requirements saved. The cheapest mix below uses them.");
}

/** Work the cheapest mix out again on the server (never trust numbers from the form) and save it as a draft. */
export async function saveCheapestDraft(f: FormData) {
  const { me, t } = await millAction(["owner", "production_operator"]);
  const recipe = uuid(str(f, "recipe_id"));
  if (!recipe) back("/mill/recipes", "err", "Recipe not found.");
  const stock = str(f, "stock") === "1";
  const path = optimizePath(recipe, stock);
  const sb = await supabaseServer();
  const d = await loadOptimizer(sb, me.branch.id, recipe, stock);
  if (!d) back("/mill/recipes", "err", "Recipe not found.");
  if (d.result.status !== "optimal") back(path, "err", "There is no mix to save: the requirements cannot all be met.");
  const { error } = await sb.rpc("save_recipe_draft", {
    p_recipe: recipe,
    p_lines: d.result.lines.map((l) => ({ material_id: l.id, kg_per_tonne: l.kgPerTonne.toFixed(2) })),
    p_note: str(f, "note") || null,
  });
  if (error) back(path, "err", dbError(t, error.message));
  revalidatePath("/mill/recipes");
  back("/mill/recipes?all=1", "ok", "Saved as a draft recipe. The recipe in use has not changed. The owner checks the draft and approves it before production can use it.");
}

export async function approveRecipe(f: FormData) {
  const { t } = await millAction(["owner"]);
  const recipe = uuid(str(f, "recipe_id"));
  if (!recipe) back("/mill/recipes", "err", "Recipe not found.");
  const sb = await supabaseServer();
  const { error } = await sb.rpc("approve_recipe", { p_recipe: recipe });
  if (error) back("/mill/recipes?all=1", "err", dbError(t, error.message));
  revalidatePath("/mill/recipes");
  back("/mill/recipes", "ok", "Draft approved. It is now the recipe in use; new batches take it.");
}

export async function saveMaterialData(f: FormData) {
  const { me, t } = await millAction(["owner"]);
  const material = uuid(str(f, "material_id"));
  const path = "/mill/recipes/materials";
  if (!material) back(path, "err", "Material not found.");
  const patch: Record<string, number | null> = {};
  for (const k of NUTRIENT_KEYS) {
    const v = dec(f.get(k));
    if (Number.isNaN(v)) back(path, "err", "Nutrient values must be numbers, for example 8.5 or 3350.");
    if (v !== null && (k === "me_kcal_kg" ? v > 10000 : v > 100)) back(path, "err", "A % cannot be above 100 and energy not above 10,000 kcal/kg.");
    patch[k] = v;
  }
  const priceRaw = str(f, "price");
  const price = priceRaw === "" ? null : toMinor(priceRaw);
  if (priceRaw !== "" && price === null) back(path, "err", "Type the price per kg, for example 42.50.");
  const sb = await supabaseServer();
  const { error } = await sb.from("materials").update(patch).eq("id", material);
  if (error) back(path, "err", dbError(t, error.message));
  const { error: e2 } = await sb.rpc("set_material_cost", { p_branch: me.branch.id, p_material: material, p_price_per_kg_minor: price });
  if (e2) back(path, "err", dbError(t, e2.message));
  revalidatePath(path);
  back(path, "ok", "Saved.");
}
