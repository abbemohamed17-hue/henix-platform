import "server-only";
import type { supabaseServer } from "./supabase/server";
import {
  costPerBagMinor, costPerTonneMinor, leastCostMix, mixNutrients, NUTRIENT_KEYS,
  type Ingredient, type MixResult, type NutrientKey, type Requirement,
} from "./lcf";

type SupabaseClient = Awaited<ReturnType<typeof supabaseServer>>;

export type Material = { id: string; name: string; kind: string } & Partial<Record<NutrientKey, number | string | null>>;
export type PriceSource = "set" | "intake";
export type Candidate = Ingredient & { priceSource: PriceSource; kgInStock: number; intakePriceMinor: number | null };

export const MATERIAL_COLS = `id, name, kind, ${NUTRIENT_KEYS.join(", ")}`;

export const nutrientsOf = (m: Material) =>
  Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, m[k] === null || m[k] === undefined ? null : Number(m[k])])) as Record<NutrientKey, number | null>;

/** Latest accepted intake price per material in the branch (newest delivery first). */
export async function latestIntakePrices(sb: SupabaseClient, branchId: string) {
  const { data } = await sb.from("deliveries").select("material_id, price_per_kg_minor, received_on, created_at")
    .eq("branch_id", branchId).eq("status", "accepted").not("price_per_kg_minor", "is", null)
    .order("received_on", { ascending: false }).order("created_at", { ascending: false }).limit(1000);
  const out = new Map<string, number>();
  for (const d of data ?? []) if (!out.has(d.material_id)) out.set(d.material_id, Number(d.price_per_kg_minor));
  return out;
}

/** Everything the "Cheapest mix" screen and its save action need, computed the same way for both. */
export async function loadOptimizer(sb: SupabaseClient, branchId: string, recipeId: string, onlyInStock: boolean) {
  const { data: recipe } = await sb.from("recipes")
    .select("id, version, status, is_active, note, product_id, products(name, bag_size_kg), recipe_lines(material_id, kg_per_tonne)")
    .eq("id", recipeId).eq("branch_id", branchId).maybeSingle();
  if (!recipe) return null;
  const [{ data: materials }, { data: costs }, intake, { data: stock }, { data: nLimits }, { data: mLimits }] = await Promise.all([
    sb.from("materials").select(MATERIAL_COLS).eq("is_active", true).order("name"),
    sb.from("material_costs").select("material_id, price_per_kg_minor").eq("branch_id", branchId),
    latestIntakePrices(sb, branchId),
    sb.from("raw_stock").select("material_id, kg").eq("branch_id", branchId),
    sb.from("recipe_nutrient_limits").select("nutrient, min_value, max_value").eq("recipe_id", recipeId),
    sb.from("recipe_material_limits").select("material_id, min_pct, max_pct").eq("recipe_id", recipeId),
  ]);
  const mats = (materials ?? []) as unknown as Material[];
  const setPrice = new Map((costs ?? []).map((x) => [x.material_id as string, Number(x.price_per_kg_minor)]));
  const kgOf = new Map((stock ?? []).map((x) => [x.material_id as string, Number(x.kg)]));
  const lim = new Map((mLimits ?? []).map((x) => [x.material_id as string, {
    min: x.min_pct === null ? null : Number(x.min_pct), max: x.max_pct === null ? null : Number(x.max_pct) }]));
  const requirements: Requirement[] = (nLimits ?? []).map((x) => ({
    nutrient: x.nutrient as NutrientKey,
    min: x.min_value === null ? null : Number(x.min_value),
    max: x.max_value === null ? null : Number(x.max_value),
  }));

  // every active material that has a price can take part; the set price wins over the last intake price
  const all: Candidate[] = mats.map((m) => {
    const set = setPrice.get(m.id);
    const fromIntake = intake.get(m.id) ?? null;
    return {
      id: m.id, name: m.name, nutrients: nutrientsOf(m),
      pricePerKgMinor: set ?? fromIntake ?? -1,
      priceSource: set !== undefined ? "set" : "intake",
      intakePriceMinor: fromIntake,
      kgInStock: kgOf.get(m.id) ?? 0,
      minPct: lim.get(m.id)?.min ?? null,
      maxPct: lim.get(m.id)?.max ?? null,
    };
  });
  const unpriced = all.filter((x) => x.pricePerKgMinor < 0);
  const priced = all.filter((x) => x.pricePerKgMinor >= 0);
  const outOfStock = onlyInStock ? priced.filter((x) => x.kgInStock <= 0) : [];
  const candidates = onlyInStock ? priced.filter((x) => x.kgInStock > 0) : priced;
  const result: MixResult = leastCostMix(candidates, requirements);
  // limits that cannot apply because their material is left out
  const droppedMinimums = [...unpriced, ...outOfStock].filter((x) => (x.minPct ?? 0) > 0);

  const product = recipe.products as unknown as { name: string; bag_size_kg: number } | null;
  const bagKg = Number(product?.bag_size_kg ?? 0);
  const current = ((recipe.recipe_lines ?? []) as { material_id: string; kg_per_tonne: number }[])
    .map((l) => ({ id: l.material_id, kgPerTonne: Number(l.kg_per_tonne), pct: Number(l.kg_per_tonne) / 10 }));
  const priceOf = new Map(priced.map((x) => [x.id, x.pricePerKgMinor]));
  const currentUnpriced = current.filter((l) => !priceOf.has(l.id)).map((l) => all.find((x) => x.id === l.id)?.name ?? "?");
  const currentCost = costPerTonneMinor(current, priceOf);
  const currentNutrients = mixNutrients(current, all);
  const used = new Set([...current.map((l) => l.id), ...(result.status === "optimal" ? result.lines.map((l) => l.id) : [])]);
  const missingValues = all.filter((x) => used.has(x.id))
    .filter((x) => requirements.some((r) => x.nutrients[r.nutrient] === null || x.nutrients[r.nutrient] === undefined))
    .map((x) => x.name);

  return {
    recipe: recipe as unknown as { id: string; version: number; status: string; is_active: boolean; note: string | null; product_id: string },
    productName: product?.name ?? "",
    bagKg,
    all, candidates, unpriced, outOfStock, droppedMinimums, requirements, limits: lim,
    current, currentCost, currentPerBag: costPerBagMinor(currentCost, bagKg), currentUnpriced, currentNutrients,
    result,
    suggestedPerBag: result.status === "optimal" ? costPerBagMinor(result.costPerTonneMinor, bagKg) : null,
    missingValues,
  };
}
export type OptimizerData = NonNullable<Awaited<ReturnType<typeof loadOptimizer>>>;
