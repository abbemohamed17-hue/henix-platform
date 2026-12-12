// Pure arithmetic for the mill planning screens (/mill/cost, /mill/plan, /mill/buy) and the
// "days left" figure on /stock. No database, no React: unit tested in tests/unit/mill-plan.test.ts.
//
// Money stays in integer minor units. Decimal inputs (kg per tonne, bag size) have at most two
// decimals in the database, so they are turned into whole hundredths and all sums are done in
// BigInt; one rounding (half up) happens at the end.

type Dec = number | string | null | undefined;

/** A decimal with at most 2 places as whole hundredths (12.5 -> 1250n). */
export function hundredths(v: Dec): bigint {
  const s = String(v ?? "0").trim();
  const m = /^(-?)(\d*)(?:\.(\d{0,}))?$/.exec(s);
  if (!m) return BigInt(Math.round(Number(s) * 100));
  const frac = (m[3] ?? "").padEnd(2, "0");
  // more than two decimals: round the rest half up
  const extra = frac.length > 2 && Number(frac[2]) >= 5 ? 1n : 0n;
  const n = BigInt(m[2] || "0") * 100n + BigInt(frac.slice(0, 2) || "0") + extra;
  return m[1] === "-" ? -n : n;
}

/** num / den rounded half up (toward +infinity on a tie). den > 0. */
export function divHalfUp(num: bigint, den: bigint): bigint {
  if (den <= 0n) throw new Error("den must be positive");
  const twice = num * 2n + den;
  const d2 = den * 2n;
  // floor division for negatives too
  const q = twice / d2;
  return twice % d2 !== 0n && twice < 0n ? q - 1n : q;
}

/** Ceiling of num / den for num >= 0, den > 0. */
const divCeil = (num: bigint, den: bigint) => (num <= 0n ? 0n : (num + den - 1n) / den);

// ------------------------------------------------------------------------------------ D1 cost
export type RecipeLine = { materialId: string; kgPerTonne: Dec };
export type CostResult = {
  /** cost of the raw material in one bag, minor units; null when a price is missing */
  costMinor: number | null;
  /** materials of the recipe with no price */
  missing: string[];
  /** kg per tonne of the recipe added up (should be 1000) */
  totalKgPerTonne: number;
};

/** Raw material cost of one bag: sum of kg/tonne / 1000 x bag kg x price per kg. */
export function costPerBag(lines: RecipeLine[], bagSizeKg: Dec, priceOf: (materialId: string) => number | null | undefined): CostResult {
  const bag = hundredths(bagSizeKg);
  let num = 0n;
  let total = 0n;
  const missing: string[] = [];
  for (const l of lines) {
    const kpt = hundredths(l.kgPerTonne);
    total += kpt;
    const p = priceOf(l.materialId);
    if (p === null || p === undefined) { missing.push(l.materialId); continue; }
    num += kpt * bag * BigInt(p);
  }
  // kpt (x100) * bag (x100) / 1000 kg per tonne
  return {
    costMinor: missing.length || !lines.length ? null : Number(divHalfUp(num, 10_000_000n)),
    missing,
    totalKgPerTonne: Number(total) / 100,
  };
}

export type Margin = { marginMinor: number; /** percent of the price, one decimal */ pct: number };

/** Margin on the sales price; null without a price above zero or without a cost. */
export function margin(priceMinor: number | null | undefined, costMinor: number | null | undefined): Margin | null {
  if (!priceMinor || priceMinor <= 0 || costMinor === null || costMinor === undefined) return null;
  const m = BigInt(priceMinor) - BigInt(costMinor);
  return { marginMinor: Number(m), pct: Number(divHalfUp(m * 1000n, BigInt(priceMinor))) / 10 };
}

/** Is the margin under the threshold (whole percent)? A missing margin is not an alert here. */
export const marginAlert = (m: Margin | null, thresholdPct: number) => m !== null && m.pct < thresholdPct;

// ------------------------------------------------------------------------------------ D2 plan
export type PlanInput = { productId: string; openBags: number; targetBags: number; stockBags: number };

/** Bags to make = open orders + target stock - finished stock in store, never below zero. */
export const bagsToMake = (p: PlanInput) => Math.max(0, p.openBags + p.targetBags - Math.max(0, p.stockBags));

export type RawNeed = { materialId: string; needKg: number; haveKg: number; shortKg: number };

/**
 * Raw kg for a plan: per product with a recipe, kg/tonne / 1000 x bags x bag kg, added up per
 * material (one rounding per material), compared with the raw store.
 */
export function rawNeeds(
  plan: { bags: number; bagSizeKg: Dec; lines: RecipeLine[] }[],
  haveKg: (materialId: string) => number,
): RawNeed[] {
  const num = new Map<string, bigint>();
  for (const p of plan) {
    if (p.bags <= 0) continue;
    const bag = hundredths(p.bagSizeKg);
    for (const l of p.lines) {
      num.set(l.materialId, (num.get(l.materialId) ?? 0n) + hundredths(l.kgPerTonne) * bag * BigInt(p.bags));
    }
  }
  return [...num].map(([materialId, n]) => {
    const needKg = Number(divHalfUp(n, 10_000_000n));
    const have = haveKg(materialId);
    return { materialId, needKg, haveKg: have, shortKg: Math.max(0, needKg - Math.max(0, have)) };
  });
}

// ------------------------------------------------------------------------------------ D4 buy
/**
 * Whole days the stock lasts at the average use of the window; null when nothing was used.
 * Stock at or below zero lasts 0 days.
 */
export function daysLeft(onHand: number, usedInWindow: number, windowDays = 30): number | null {
  if (!(usedInWindow > 0) || windowDays <= 0) return null;
  if (onHand <= 0) return 0;
  return Number((BigInt(Math.trunc(onHand)) * BigInt(windowDays)) / BigInt(Math.trunc(usedInWindow)));
}

/** Average use per day, one decimal (for display). */
export const perDay = (usedInWindow: number, windowDays = 30) =>
  windowDays > 0 ? Math.round((Math.max(0, usedInWindow) / windowDays) * 10) / 10 : 0;

/** Quantity to buy so stock covers coverDays at the window's average use: whole units, rounded up. */
export function suggestQty(onHand: number, usedInWindow: number, coverDays: number, windowDays = 30): number {
  if (!(usedInWindow > 0) || coverDays <= 0 || windowDays <= 0) return 0;
  const need = divCeil(BigInt(Math.trunc(usedInWindow)) * BigInt(coverDays), BigInt(windowDays));
  return Math.max(0, Number(need) - Math.max(0, Math.trunc(onHand)));
}

export type Offer = { supplierId: string; supplier: string; priceMinor: number; currency: string; pricedOn: string; leadDays: number | null };

/** Cheapest offer in the branch currency (other currencies are never converted); newest on a tie. */
export function cheapest(offers: Offer[], currency: string): Offer | null {
  let best: Offer | null = null;
  for (const o of offers) {
    if (o.currency !== currency) continue;
    if (!best || o.priceMinor < best.priceMinor || (o.priceMinor === best.priceMinor && o.pricedOn > best.pricedOn)) best = o;
  }
  return best;
}
