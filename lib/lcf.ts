// Least-cost feed formulation. A small linear-programme solver (two-phase simplex with Bland's
// rule, so degenerate problems cannot cycle) and the feed layer on top of it. No dependency.
// Pure functions: no database, no server code, so it runs in unit tests and on the server alike.

// ---------------------------------------------------------------- the LP solver

export type Op = "<=" | ">=" | "=";
export type LinearConstraint = { id: string; coef: number[]; op: Op; rhs: number };
export type LinearProgram = {
  /** minimise sum(cost[i] * x[i]) */
  cost: number[];
  constraints: LinearConstraint[];
  /** finite lower bound per variable, default 0 */
  lower?: (number | null | undefined)[];
  /** upper bound per variable, default none (Infinity) */
  upper?: (number | null | undefined)[];
  /** ids used for bounds when conflicts are reported (default "lower:i" / "upper:i") */
  lowerIds?: string[];
  upperIds?: string[];
};
export type LPResult =
  | { status: "optimal"; x: number[]; objective: number; iterations: number }
  | { status: "infeasible" }
  | { status: "unbounded" };

const EPS = 1e-9;
const MAX_ITER = 50_000;

type Tableau = { T: number[][]; basis: number[]; n: number; iterations: number };

function pivot(tab: Tableau, obj: number[], r: number, j: number) {
  const { T } = tab;
  const row = T[r];
  const p = row[j];
  for (let k = 0; k < row.length; k++) row[k] /= p;
  row[j] = 1;
  const elim = (other: number[]) => {
    const f = other[j];
    if (f === 0) return;
    for (let k = 0; k < other.length; k++) {
      const v = other[k] - f * row[k];
      other[k] = Math.abs(v) < 1e-12 ? 0 : v;
    }
    other[j] = 0;
  };
  for (let i = 0; i < T.length; i++) if (i !== r) elim(T[i]);
  elim(obj);
  tab.basis[r] = j;
  tab.iterations++;
  if (tab.iterations > MAX_ITER) throw new Error("simplex did not finish");
}

/** Minimise with the reduced-cost row obj; columns >= allowedUpTo may not enter. */
function runSimplex(tab: Tableau, obj: number[], allowedUpTo: number): "optimal" | "unbounded" {
  const { T, basis } = tab;
  const rhs = obj.length - 1;
  for (;;) {
    // Bland: the lowest-numbered column with a negative reduced cost enters
    let j = -1;
    for (let k = 0; k < allowedUpTo; k++) if (obj[k] < -EPS) { j = k; break; }
    if (j < 0) return "optimal";
    // ratio test; ties go to the lowest-numbered basic variable (Bland)
    let r = -1;
    let best = Infinity;
    for (let i = 0; i < T.length; i++) {
      const a = T[i][j];
      if (a <= EPS) continue;
      const ratio = Math.max(0, T[i][rhs]) / a;
      if (ratio < best - 1e-12 || (Math.abs(ratio - best) <= 1e-12 && basis[i] < basis[r])) {
        best = ratio;
        r = i;
      }
    }
    if (r < 0) return "unbounded";
    pivot(tab, obj, r, j);
  }
}

/** min c.y, A y = b (b >= 0), y >= 0. */
function solveStandard(A: number[][], b: number[], c: number[], phase1Only: boolean):
  { status: "optimal"; y: number[]; iterations: number } | { status: "infeasible" } | { status: "unbounded" } {
  const m = A.length;
  const n = c.length;
  const width = n + m + 1;
  const T = A.map((row, i) => {
    const r = new Array<number>(width).fill(0);
    for (let k = 0; k < n; k++) r[k] = row[k];
    r[n + i] = 1;
    r[width - 1] = b[i];
    return r;
  });
  const tab: Tableau = { T, basis: Array.from({ length: m }, (_, i) => n + i), n, iterations: 0 };

  // phase 1: minimise the sum of the artificial variables
  const obj1 = new Array<number>(width).fill(0);
  for (let i = 0; i < m; i++) obj1[n + i] = 1;
  for (let i = 0; i < m; i++) for (let k = 0; k < width; k++) obj1[k] -= T[i][k];
  runSimplex(tab, obj1, n + m);
  const infeas = -obj1[width - 1];
  const scale = 1 + b.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
  if (infeas > 1e-7 * scale) return { status: "infeasible" };

  // drive artificials still in the basis (at zero) out where a real column can take their place;
  // a row with no real column left is redundant and keeps its artificial at zero
  for (let i = 0; i < m; i++) {
    if (tab.basis[i] < n) continue;
    let j = -1;
    let big = EPS;
    for (let k = 0; k < n; k++) if (Math.abs(T[i][k]) > big) { big = Math.abs(T[i][k]); j = k; }
    if (j >= 0) pivot(tab, obj1, i, j);
  }

  if (!phase1Only) {
    const obj2 = new Array<number>(width).fill(0);
    for (let k = 0; k < n; k++) obj2[k] = c[k];
    for (let i = 0; i < m; i++) {
      const cb = tab.basis[i] < n ? c[tab.basis[i]] : 0;
      if (cb === 0) continue;
      for (let k = 0; k < width; k++) obj2[k] -= cb * T[i][k];
    }
    if (runSimplex(tab, obj2, n) === "unbounded") return { status: "unbounded" };
  }
  const y = new Array<number>(n).fill(0);
  for (let i = 0; i < m; i++) if (tab.basis[i] < n) y[tab.basis[i]] = Math.max(0, T[i][width - 1]);
  return { status: "optimal", y, iterations: tab.iterations };
}

function solveInternal(lp: LinearProgram, phase1Only: boolean): LPResult {
  const nv = lp.cost.length;
  const lo = Array.from({ length: nv }, (_, i) => lp.lower?.[i] ?? 0);
  const hi = Array.from({ length: nv }, (_, i) => lp.upper?.[i] ?? Infinity);
  for (let i = 0; i < nv; i++) {
    if (!Number.isFinite(lo[i])) throw new Error("every variable needs a finite lower bound");
    if (hi[i] < lo[i] - EPS) return { status: "infeasible" };
  }
  for (const k of lp.constraints) {
    if (k.coef.length !== nv) throw new Error(`constraint ${k.id} has ${k.coef.length} coefficients, expected ${nv}`);
  }
  // rows in y = x - lo >= 0, before slacks: [coef, op, rhs]
  const rows: { coef: number[]; op: Op; rhs: number }[] = [];
  for (const k of lp.constraints) {
    const shift = k.coef.reduce((a, v, i) => a + v * lo[i], 0);
    rows.push({ coef: k.coef.slice(), op: k.op, rhs: k.rhs - shift });
  }
  for (let i = 0; i < nv; i++) {
    if (!Number.isFinite(hi[i])) continue;
    const coef = new Array<number>(nv).fill(0);
    coef[i] = 1;
    rows.push({ coef, op: "<=", rhs: Math.max(0, hi[i] - lo[i]) });
  }
  const nSlack = rows.filter((r) => r.op !== "=").length;
  const width = nv + nSlack;
  const A: number[][] = [];
  const b: number[] = [];
  let s = nv;
  for (const r of rows) {
    const row = new Array<number>(width).fill(0);
    for (let i = 0; i < nv; i++) row[i] = r.coef[i];
    if (r.op === "<=") row[s++] = 1;
    else if (r.op === ">=") row[s++] = -1;
    let rhs = r.rhs;
    // scale each row so its largest coefficient is 1: keeps the tolerances meaningful
    const big = row.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
    if (big > 0) {
      for (let k = 0; k < width; k++) row[k] /= big;
      rhs /= big;
    } else if (Math.abs(rhs) > EPS && !(r.op === "<=" && rhs > 0) && !(r.op === ">=" && rhs < 0)) {
      return { status: "infeasible" };                // 0 = 5, 0 >= 5, 0 <= -5
    } else {
      continue;                                       // 0 <= 5: always true, leave out
    }
    if (rhs < 0) {
      for (let k = 0; k < width; k++) row[k] = -row[k];
      rhs = -rhs;
    }
    A.push(row);
    b.push(rhs);
  }
  const c = new Array<number>(width).fill(0);
  for (let i = 0; i < nv; i++) c[i] = lp.cost[i];
  const res = solveStandard(A, b, c, phase1Only);
  if (res.status !== "optimal") return res;
  const x = Array.from({ length: nv }, (_, i) => lo[i] + res.y[i]);
  const objective = x.reduce((a, v, i) => a + v * lp.cost[i], 0);
  return { status: "optimal", x, objective, iterations: res.iterations };
}

/** Solve a linear programme: minimise cost.x subject to the constraints and bounds. */
export function solveLP(lp: LinearProgram): LPResult {
  return solveInternal(lp, false);
}

/**
 * For an infeasible programme, a smallest set of constraints and bounds that cannot all hold
 * together (an irreducible infeasible set, found with a deletion filter). Returns [] when the
 * programme is feasible. Bounds take part as "lower:i" / "upper:i" (or the given ids); a lower
 * bound of 0 or below counts as fixed. Best effort: a different set may conflict as well.
 */
export function findConflicts(lp: LinearProgram): string[] {
  const nv = lp.cost.length;
  type El = LinearConstraint;
  const fixedLower = Array.from({ length: nv }, (_, i) => Math.min(0, lp.lower?.[i] ?? 0));
  const els: El[] = [...lp.constraints];
  for (let i = 0; i < nv; i++) {
    const l = lp.lower?.[i] ?? 0;
    const u = lp.upper?.[i];
    const unit = Array.from({ length: nv }, (_, k) => (k === i ? 1 : 0));
    if (l > 0) els.push({ id: lp.lowerIds?.[i] ?? `lower:${i}`, coef: unit, op: ">=", rhs: l });
    if (u !== null && u !== undefined && Number.isFinite(u)) els.push({ id: lp.upperIds?.[i] ?? `upper:${i}`, coef: unit, op: "<=", rhs: u });
  }
  const zero = new Array<number>(nv).fill(0);
  const feasible = (set: El[]) =>
    solveInternal({ cost: zero, constraints: set, lower: fixedLower }, true).status !== "infeasible";
  if (feasible(els)) return [];
  let keep = els;
  for (const e of els) {
    const without = keep.filter((x) => x !== e);
    if (!feasible(without)) keep = without;
  }
  return keep.map((e) => e.id);
}

// ---------------------------------------------------------------- feed formulation

export const NUTRIENTS = [
  { key: "crude_protein_pct", label: "Crude protein", unit: "%" },
  { key: "me_kcal_kg", label: "Energy (ME)", unit: "kcal/kg" },
  { key: "fat_pct", label: "Fat", unit: "%" },
  { key: "fibre_pct", label: "Fibre", unit: "%" },
  { key: "calcium_pct", label: "Calcium", unit: "%" },
  { key: "phosphorus_pct", label: "Phosphorus", unit: "%" },
  { key: "lysine_pct", label: "Lysine", unit: "%" },
  { key: "methionine_pct", label: "Methionine", unit: "%" },
] as const;
export type NutrientKey = (typeof NUTRIENTS)[number]["key"];
export const NUTRIENT_KEYS = NUTRIENTS.map((n) => n.key) as NutrientKey[];
export const nutrientInfo = (k: NutrientKey) => NUTRIENTS.find((n) => n.key === k)!;

export type Ingredient = {
  id: string;
  name: string;
  /** current price, integer minor units per kg */
  pricePerKgMinor: number;
  /** value per kg of the material; null or missing counts as 0 */
  nutrients: Partial<Record<NutrientKey, number | null>>;
  /** inclusion limits in % of the mix */
  minPct?: number | null;
  maxPct?: number | null;
};
export type Requirement = { nutrient: NutrientKey; min?: number | null; max?: number | null };
export type MixLine = { id: string; name: string; pct: number; kgPerTonne: number };
export type Conflict = { id: string; label: string };
export type MixResult =
  | { status: "optimal"; lines: MixLine[]; costPerTonneMinor: number; nutrients: Record<NutrientKey, number> }
  | { status: "infeasible"; conflicts: Conflict[] }
  | { status: "unbounded" }
  | { status: "no_ingredients" };

const fmt = (v: number) => String(Number(v.toFixed(3)));

/** Nutrient content of a mix given as % per ingredient id. */
export function mixNutrients(pcts: { id: string; pct: number }[], ingredients: Pick<Ingredient, "id" | "nutrients">[]) {
  const byId = new Map(ingredients.map((i) => [i.id, i]));
  const out = Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, 0])) as Record<NutrientKey, number>;
  for (const p of pcts) {
    const ing = byId.get(p.id);
    if (!ing) continue;
    for (const k of NUTRIENT_KEYS) out[k] += (p.pct * Number(ing.nutrients[k] ?? 0)) / 100;
  }
  return out;
}

/** Cost of one tonne, integer minor units, from kg per tonne and price per kg. */
export function costPerTonneMinor(lines: { id: string; kgPerTonne: number }[], prices: Map<string, number>) {
  return Math.round(lines.reduce((a, l) => a + l.kgPerTonne * (prices.get(l.id) ?? 0), 0));
}

/** Cost of one bag of bagKg, from the cost per tonne. */
export const costPerBagMinor = (perTonneMinor: number, bagKg: number) => Math.round((perTonneMinor * bagKg) / 1000);

/**
 * Turn percentages into kg per tonne with 2 decimals that add up to exactly 1000 kg.
 * Lines below 0.01 kg are dropped; the rounding remainder goes to the largest line.
 */
export function toKgPerTonne<T extends { pct: number }>(lines: T[]): (T & { kgPerTonne: number })[] {
  const cents = lines.map((l) => ({ l, c: Math.round(l.pct * 1000) })).filter((x) => x.c > 0); // 0.01 kg units
  if (!cents.length) return [];
  const diff = 100_000 - cents.reduce((a, x) => a + x.c, 0);
  let big = 0;
  for (let i = 1; i < cents.length; i++) if (cents[i].c > cents[big].c) big = i;
  cents[big].c += diff;
  return cents.filter((x) => x.c > 0).map((x) => ({ ...x.l, kgPerTonne: x.c / 100 }));
}

/**
 * The cheapest mix: minimise cost per tonne so that the inclusions add up to 100%, each
 * nutrient lies within its min/max, and each ingredient within its own min/max %.
 */
export function leastCostMix(ingredients: Ingredient[], requirements: Requirement[]): MixResult {
  if (!ingredients.length) return { status: "no_ingredients" };
  const n = ingredients.length;
  const constraints: LinearConstraint[] = [];
  const labels = new Map<string, string>([["total", "All materials together make 100%"]]);
  for (const r of requirements) {
    const info = nutrientInfo(r.nutrient);
    const coef = ingredients.map((i) => Number(i.nutrients[r.nutrient] ?? 0) / 100);
    if (r.min !== null && r.min !== undefined) {
      const id = `min:${r.nutrient}`;
      constraints.push({ id, coef, op: ">=", rhs: r.min });
      labels.set(id, `${info.label} at least ${fmt(r.min)} ${info.unit}`);
    }
    if (r.max !== null && r.max !== undefined) {
      const id = `max:${r.nutrient}`;
      constraints.push({ id, coef, op: "<=", rhs: r.max });
      labels.set(id, `${info.label} at most ${fmt(r.max)} ${info.unit}`);
    }
  }
  // last, so the conflict search tries to leave out the user's own limits first
  constraints.push({ id: "total", coef: new Array<number>(n).fill(1), op: "=", rhs: 100 });
  const lowerIds = ingredients.map((i) => `minpct:${i.id}`);
  const upperIds = ingredients.map((i) => `maxpct:${i.id}`);
  ingredients.forEach((i) => {
    labels.set(`minpct:${i.id}`, `${i.name} at least ${fmt(i.minPct ?? 0)}%`);
    labels.set(`maxpct:${i.id}`, `${i.name} at most ${fmt(i.maxPct ?? 100)}%`);
  });
  const lp: LinearProgram = {
    // x is % of the mix: 1% of a tonne is 10 kg
    cost: ingredients.map((i) => i.pricePerKgMinor * 10),
    constraints,
    lower: ingredients.map((i) => Math.max(0, i.minPct ?? 0)),
    // no own maximum: "total = 100%" already caps it (and keeps it out of conflict reports)
    upper: ingredients.map((i) => (i.maxPct === null || i.maxPct === undefined ? null : Math.min(100, i.maxPct))),
    lowerIds,
    upperIds,
  };
  const res = solveLP(lp);
  if (res.status === "unbounded") return { status: "unbounded" };
  if (res.status === "infeasible") {
    const ids = findConflicts(lp);
    return { status: "infeasible", conflicts: ids.map((id) => ({ id, label: labels.get(id) ?? id })) };
  }
  const lines = toKgPerTonne(ingredients.map((ing, k) => ({ id: ing.id, name: ing.name, pct: res.x[k] })))
    .map((l) => ({ ...l, pct: l.kgPerTonne / 10 }))
    .sort((a, b) => b.kgPerTonne - a.kgPerTonne);
  const prices = new Map(ingredients.map((i) => [i.id, i.pricePerKgMinor]));
  return {
    status: "optimal",
    lines,
    costPerTonneMinor: costPerTonneMinor(lines, prices),
    nutrients: mixNutrients(lines, ingredients),
  };
}

/** Does value v meet the requirement (with a small tolerance for the 0.01 kg rounding)? */
export function meets(v: number, r: Pick<Requirement, "min" | "max">) {
  const tol = (x: number) => 1e-3 * Math.max(1, Math.abs(x));
  if (r.min !== null && r.min !== undefined && v < r.min - tol(r.min)) return false;
  if (r.max !== null && r.max !== undefined && v > r.max + tol(r.max)) return false;
  return true;
}
