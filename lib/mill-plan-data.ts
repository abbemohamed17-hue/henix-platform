import "server-only";
import type { supabaseServer } from "./supabase/server";

type SupabaseClient = Awaited<ReturnType<typeof supabaseServer>>;
import {
  bagsToMake, cheapest, costPerBag, daysLeft, margin, marginAlert, perDay, rawNeeds, suggestQty,
  type Margin, type Offer, type RawNeed, type RecipeLine,
} from "./mill-plan";

// Loads the inputs for the mill planning screens (every read checks role and branch in the
// database) and runs the pure arithmetic from lib/mill-plan.ts.

export const USAGE_DAYS = 30;
export const DEFAULT_MARGIN_PCT = 15;
export const DEFAULT_COVER_DAYS = 14;

type Recipe = { id: string; product_id: string; version: number; lines: RecipeLine[] };

/** The newest active recipe per product of the branch (the one a new batch uses). */
async function activeRecipes(sb: SupabaseClient, branch: string): Promise<Map<string, Recipe>> {
  const { data } = await sb.from("recipes").select("id, product_id, version, recipe_lines(material_id, kg_per_tonne)")
    .eq("branch_id", branch).eq("is_active", true).order("version", { ascending: false });
  const out = new Map<string, Recipe>();
  for (const r of (data ?? []) as unknown as { id: string; product_id: string; version: number; recipe_lines: { material_id: string; kg_per_tonne: number }[] }[]) {
    if (out.has(r.product_id)) continue;
    out.set(r.product_id, { id: r.id, product_id: r.product_id, version: r.version,
      lines: r.recipe_lines.map((l) => ({ materialId: l.material_id, kgPerTonne: l.kg_per_tonne })) });
  }
  return out;
}

export async function millSettings(sb: SupabaseClient, branch: string) {
  const { data } = await sb.from("mill_plan_settings").select("margin_alert_pct, cover_days").eq("branch_id", branch).maybeSingle();
  return { marginPct: data?.margin_alert_pct ?? DEFAULT_MARGIN_PCT, coverDays: data?.cover_days ?? DEFAULT_COVER_DAYS, saved: !!data };
}

async function materialNames(sb: SupabaseClient) {
  const { data } = await sb.from("materials").select("id, name, bag_kg, is_active");
  return new Map((data ?? []).map((m) => [m.id as string, m as { id: string; name: string; bag_kg: number | null; is_active: boolean }]));
}

// ------------------------------------------------------------------------------------ D1
export type CostRow = {
  productId: string; name: string; bagSizeKg: number; recipeVersion: number | null;
  costMinor: number | null; missing: string[]; totalKgPerTonne: number;
  priceMinor: number | null; margin: Margin | null; thresholdPct: number; ownThreshold: number | null; alert: boolean;
};
export type RawPrice = { materialId: string; name: string; priceMinor: number | null; source: string | null; pricedOn: string | null; used: boolean };

export async function loadCost(sb: SupabaseClient, branch: { id: string; currency: string }) {
  const [recipes, settings, names, { data: products }, { data: rp }, { data: sale }, { data: own }] = await Promise.all([
    activeRecipes(sb, branch.id),
    millSettings(sb, branch.id),
    materialNames(sb),
    sb.from("products").select("id, name, bag_size_kg").eq("is_active", true).order("name"),
    sb.rpc("mill_raw_prices", { p_branch: branch.id }),
    sb.from("current_prices").select("product_id, price_minor, currency").eq("branch_id", branch.id),
    sb.from("product_margin_alerts").select("product_id, margin_alert_pct").eq("branch_id", branch.id),
  ]);
  const price = new Map<string, number | null>();
  const rawPrices: RawPrice[] = [];
  const used = new Set([...recipes.values()].flatMap((r) => r.lines.map((l) => l.materialId)));
  for (const r of (rp ?? []) as { material_id: string; price_per_kg_minor: number | null; currency: string | null; source: string | null; priced_on: string | null }[]) {
    // a price in another currency is never converted: treat it as missing
    const p = r.price_per_kg_minor !== null && r.currency === branch.currency ? Number(r.price_per_kg_minor) : null;
    price.set(r.material_id, p);
    rawPrices.push({ materialId: r.material_id, name: names.get(r.material_id)?.name ?? "?", priceMinor: p,
      source: p === null ? null : r.source, pricedOn: r.priced_on, used: used.has(r.material_id) });
  }
  rawPrices.sort((a, b) => Number(b.used) - Number(a.used) || a.name.localeCompare(b.name));
  const salePrice = new Map((sale ?? []).filter((s) => s.currency === branch.currency).map((s) => [s.product_id as string, Number(s.price_minor)]));
  const ownPct = new Map((own ?? []).map((o) => [o.product_id as string, o.margin_alert_pct as number]));
  const rows: CostRow[] = [];
  for (const p of products ?? []) {
    const r = recipes.get(p.id);
    if (!r && !salePrice.has(p.id)) continue;
    const c = r ? costPerBag(r.lines, p.bag_size_kg, (m) => price.get(m) ?? null) : { costMinor: null, missing: [], totalKgPerTonne: 0 };
    const sp = salePrice.get(p.id) ?? null;
    const m = margin(sp, c.costMinor);
    const threshold = ownPct.get(p.id) ?? settings.marginPct;
    rows.push({ productId: p.id, name: p.name, bagSizeKg: Number(p.bag_size_kg), recipeVersion: r?.version ?? null,
      costMinor: c.costMinor, missing: c.missing.map((x) => names.get(x)?.name ?? "?"), totalKgPerTonne: c.totalKgPerTonne,
      priceMinor: sp, margin: m, thresholdPct: threshold, ownThreshold: ownPct.get(p.id) ?? null, alert: marginAlert(m, threshold) });
  }
  rows.sort((a, b) => Number(b.alert) - Number(a.alert) || a.name.localeCompare(b.name));
  return { rows, rawPrices, settings };
}

// ------------------------------------------------------------------------------------ D2
export type PlanRow = { productId: string; name: string; bagSizeKg: number; openBags: number; orders: number; targetBags: number;
  stockBags: number; makeBags: number; hasRecipe: boolean };
export type NeedRow = RawNeed & { name: string };

export async function loadPlan(sb: SupabaseClient, branch: string) {
  const [recipes, names, { data: products }, { data: demand }, { data: pbs }, { data: fin }, { data: raw }] = await Promise.all([
    activeRecipes(sb, branch),
    materialNames(sb),
    sb.from("products").select("id, name, bag_size_kg").eq("is_active", true).order("name"),
    sb.rpc("mill_open_demand", { p_branch: branch }),
    sb.from("product_branch_settings").select("product_id, reorder_level_bags").eq("branch_id", branch),
    sb.from("mill_stock_by_product").select("product_id, bags").eq("branch_id", branch),
    sb.from("raw_stock").select("material_id, kg").eq("branch_id", branch),
  ]);
  const open = new Map(((demand ?? []) as { product_id: string; bags: number; orders: number }[]).map((d) => [d.product_id, d]));
  const target = new Map((pbs ?? []).map((x) => [x.product_id as string, Number(x.reorder_level_bags)]));
  const stock = new Map((fin ?? []).map((x) => [x.product_id as string, Number(x.bags)]));
  const rows: PlanRow[] = [];
  for (const p of products ?? []) {
    const o = open.get(p.id);
    const input = { productId: p.id, openBags: Number(o?.bags ?? 0), targetBags: target.get(p.id) ?? 0, stockBags: stock.get(p.id) ?? 0 };
    // only products the mill makes or is asked for
    if (!recipes.has(p.id) && !input.openBags && !input.targetBags) continue;
    rows.push({ ...input, name: p.name, bagSizeKg: Number(p.bag_size_kg), orders: o?.orders ?? 0, makeBags: bagsToMake(input), hasRecipe: recipes.has(p.id) });
  }
  rows.sort((a, b) => b.makeBags - a.makeBags || a.name.localeCompare(b.name));
  const have = new Map((raw ?? []).map((r) => [r.material_id as string, Number(r.kg)]));
  const needs: NeedRow[] = rawNeeds(
    rows.filter((r) => r.hasRecipe).map((r) => ({ bags: r.makeBags, bagSizeKg: r.bagSizeKg, lines: recipes.get(r.productId)!.lines })),
    (m) => have.get(m) ?? 0,
  ).map((n) => ({ ...n, name: names.get(n.materialId)?.name ?? "?" }))
    .sort((a, b) => b.shortKg - a.shortKg || a.name.localeCompare(b.name));
  return { rows, needs };
}

// ------------------------------------------------------------------------------------ D4
export type BuyRow = { materialId: string; name: string; bagKg: number | null; onHandKg: number; usedKg: number; perDayKg: number;
  daysLeft: number | null; suggestKg: number; best: Offer | null; offers: number };

export async function loadBuy(sb: SupabaseClient, branch: { id: string; currency: string }) {
  const [settings, { data: raw }, { data: usage }, { data: offers }] = await Promise.all([
    millSettings(sb, branch.id),
    sb.from("raw_stock").select("material_id, name, bag_kg, kg").eq("branch_id", branch.id).order("name"),
    sb.rpc("mill_raw_usage", { p_branch: branch.id, p_days: USAGE_DAYS }),
    sb.rpc("mill_supplier_offers", { p_branch: branch.id }),
  ]);
  const used = new Map(((usage ?? []) as { material_id: string; used_kg: number }[]).map((u) => [u.material_id, Number(u.used_kg)]));
  const byMat = new Map<string, Offer[]>();
  for (const o of (offers ?? []) as { material_id: string; supplier_id: string; supplier: string; price_per_kg_minor: number; currency: string; priced_on: string; lead_days: number | null }[]) {
    const list = byMat.get(o.material_id) ?? [];
    list.push({ supplierId: o.supplier_id, supplier: o.supplier, priceMinor: Number(o.price_per_kg_minor), currency: o.currency,
      pricedOn: o.priced_on, leadDays: o.lead_days === null ? null : Number(o.lead_days) });
    byMat.set(o.material_id, list);
  }
  const rows: BuyRow[] = (raw ?? []).map((r) => {
    const u = used.get(r.material_id) ?? 0;
    const onHand = Number(r.kg);
    const list = byMat.get(r.material_id) ?? [];
    return { materialId: r.material_id, name: r.name, bagKg: r.bag_kg === null ? null : Number(r.bag_kg), onHandKg: onHand, usedKg: u,
      perDayKg: perDay(u, USAGE_DAYS), daysLeft: daysLeft(onHand, u, USAGE_DAYS), suggestKg: suggestQty(onHand, u, settings.coverDays, USAGE_DAYS),
      best: cheapest(list, branch.currency), offers: list.length };
  });
  rows.sort((a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity) || a.name.localeCompare(b.name));
  return { rows, settings };
}
