import { describe, expect, it } from "vitest";
import {
  costPerBagMinor, costPerTonneMinor, findConflicts, leastCostMix, meets, mixNutrients, solveLP, toKgPerTonne,
  type Ingredient, type LinearProgram,
} from "../../lib/lcf";

const optimal = (lp: LinearProgram) => {
  const r = solveLP(lp);
  if (r.status !== "optimal") throw new Error(`expected optimal, got ${r.status}`);
  return r;
};

describe("solveLP: textbook problems", () => {
  it("Wyndor glass (Hillier & Lieberman): max 3x + 5y -> (2, 6), 36", () => {
    const r = optimal({
      cost: [-3, -5],
      constraints: [
        { id: "a", coef: [1, 0], op: "<=", rhs: 4 },
        { id: "b", coef: [0, 2], op: "<=", rhs: 12 },
        { id: "c", coef: [3, 2], op: "<=", rhs: 18 },
      ],
    });
    expect(r.x[0]).toBeCloseTo(2, 9);
    expect(r.x[1]).toBeCloseTo(6, 9);
    expect(r.objective).toBeCloseTo(-36, 9);
  });

  it("a diet problem with >= rows needs phase 1: min 0.6x + y -> (3, 1), 2.8", () => {
    const r = optimal({
      cost: [0.6, 1],
      constraints: [
        { id: "a", coef: [10, 4], op: ">=", rhs: 20 },
        { id: "b", coef: [5, 5], op: ">=", rhs: 20 },
        { id: "c", coef: [2, 6], op: ">=", rhs: 12 },
      ],
    });
    expect(r.x[0]).toBeCloseTo(3, 9);
    expect(r.x[1]).toBeCloseTo(1, 9);
    expect(r.objective).toBeCloseTo(2.8, 9);
  });

  it("equality rows, a redundant equality and a negative right-hand side", () => {
    const r = optimal({
      cost: [1, 2, 3],
      constraints: [
        { id: "sum", coef: [1, 1, 1], op: "=", rhs: 10 },
        { id: "sum2", coef: [2, 2, 2], op: "=", rhs: 20 },          // the same row twice
        { id: "neg", coef: [-1, 0, 0], op: ">=", rhs: -4 },          // x <= 4
        { id: "z", coef: [0, 0, 1], op: ">=", rhs: 1 },
      ],
    });
    expect(r.x).toEqual([expect.closeTo(4, 9), expect.closeTo(5, 9), expect.closeTo(1, 9)]);
    expect(r.objective).toBeCloseTo(4 + 10 + 3, 9);
  });

  it("Beale's cycling example terminates with Bland's rule (degenerate)", () => {
    // min -3/4 x4 + 20 x5 - 1/2 x6 + 6 x7: cycles forever with the textbook largest-coefficient rule
    const r = optimal({
      cost: [-0.75, 20, -0.5, 6],
      constraints: [
        { id: "1", coef: [0.25, -8, -1, 9], op: "<=", rhs: 0 },
        { id: "2", coef: [0.5, -12, -0.5, 3], op: "<=", rhs: 0 },
        { id: "3", coef: [0, 0, 1, 0], op: "<=", rhs: 1 },
      ],
    });
    expect(r.objective).toBeCloseTo(-1.25, 9);
    expect(r.x[0]).toBeCloseTo(1, 9);
    expect(r.x[2]).toBeCloseTo(1, 9);
  });

  it("a degenerate vertex where many constraints meet", () => {
    const r = optimal({
      cost: [-1, -1],
      constraints: [
        { id: "a", coef: [1, 0], op: "<=", rhs: 1 },
        { id: "b", coef: [0, 1], op: "<=", rhs: 1 },
        { id: "c", coef: [1, 1], op: "<=", rhs: 2 },
        { id: "d", coef: [2, 1], op: "<=", rhs: 3 },
        { id: "e", coef: [1, 2], op: "<=", rhs: 3 },
      ],
    });
    expect(r.objective).toBeCloseTo(-2, 9);
  });

  it("lower and upper bounds, including negative lower bounds", () => {
    const r = optimal({
      cost: [1, -1],
      constraints: [{ id: "a", coef: [1, 1], op: ">=", rhs: -10 }],
      lower: [-3, 2],
      upper: [null, 7],
    });
    expect(r.x[0]).toBeCloseTo(-3, 9);
    expect(r.x[1]).toBeCloseTo(7, 9);
    const fixed = optimal({ cost: [5], constraints: [], lower: [2], upper: [2] });
    expect(fixed.x[0]).toBeCloseTo(2, 9);
  });

  it("reports unbounded and infeasible", () => {
    expect(solveLP({ cost: [-1, 0], constraints: [{ id: "a", coef: [1, -1], op: "<=", rhs: 1 }] }).status).toBe("unbounded");
    expect(solveLP({ cost: [1], constraints: [{ id: "a", coef: [1], op: ">=", rhs: 5 }], upper: [3] }).status).toBe("infeasible");
    expect(solveLP({ cost: [1], constraints: [], lower: [4], upper: [3] }).status).toBe("infeasible");
    expect(solveLP({ cost: [1], constraints: [{ id: "z", coef: [0], op: "=", rhs: 2 }] }).status).toBe("infeasible");
    expect(solveLP({ cost: [1], constraints: [{ id: "z", coef: [0], op: "<=", rhs: 2 }] }).status).toBe("optimal");
  });

  it("refuses badly shaped input", () => {
    expect(() => solveLP({ cost: [1, 1], constraints: [{ id: "a", coef: [1], op: "<=", rhs: 1 }] })).toThrow(/coefficients/);
    expect(() => solveLP({ cost: [1], constraints: [], lower: [-Infinity] })).toThrow(/lower bound/);
  });

  it("agrees with brute force on random small problems", () => {
    // deterministic pseudo-random generator
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let t = 0; t < 200; t++) {
      const cost = [Math.round(rnd() * 20 - 5), Math.round(rnd() * 20 - 5)];
      const constraints = Array.from({ length: 3 }, (_, i) => ({
        id: String(i), coef: [Math.round(rnd() * 10 - 3), Math.round(rnd() * 10 - 3)],
        op: (rnd() < 0.5 ? "<=" : ">=") as "<=" | ">=", rhs: Math.round(rnd() * 20 - 5),
      }));
      const lp = { cost, constraints, upper: [10, 10] };
      // brute force on a fine grid over the box [0,10]^2 can only find a value >= the true optimum
      let best = Infinity;
      for (let a = 0; a <= 400; a++) for (let b = 0; b <= 400; b++) {
        const x = [a / 40, b / 40];
        if (constraints.every((k) => {
          const v = k.coef[0] * x[0] + k.coef[1] * x[1];
          return k.op === "<=" ? v <= k.rhs + 1e-9 : v >= k.rhs - 1e-9;
        })) best = Math.min(best, cost[0] * x[0] + cost[1] * x[1]);
      }
      const r = solveLP(lp);
      if (r.status === "optimal") {
        for (const k of constraints) {
          const v = k.coef[0] * r.x[0] + k.coef[1] * r.x[1];
          if (k.op === "<=") expect(v).toBeLessThanOrEqual(k.rhs + 1e-6); else expect(v).toBeGreaterThanOrEqual(k.rhs - 1e-6);
        }
        expect(r.objective).toBeLessThanOrEqual(best + 1e-6);
        if (Number.isFinite(best)) expect(best - r.objective).toBeLessThan(1.5); // grid step 0.025 * |cost| <= 15*0.05
      } else {
        expect(r.status).toBe("infeasible");
        expect(best).toBe(Infinity);
      }
    }
  });
});

describe("findConflicts", () => {
  it("names the constraints that clash and leaves out the innocent ones", () => {
    const lp: LinearProgram = {
      cost: [1, 1, 1],
      constraints: [
        { id: "need10", coef: [1, 1, 0], op: ">=", rhs: 10 },
        { id: "zcap", coef: [0, 0, 1], op: "<=", rhs: 5 },
      ],
      upper: [3, 3, null],
    };
    expect(solveLP(lp).status).toBe("infeasible");
    expect(findConflicts(lp).sort()).toEqual(["need10", "upper:0", "upper:1"]);
  });

  it("is empty for a feasible programme", () => {
    expect(findConflicts({ cost: [1], constraints: [{ id: "a", coef: [1], op: "<=", rhs: 3 }] })).toEqual([]);
  });

  it("finds conflicting lower bounds with custom ids", () => {
    const lp: LinearProgram = {
      cost: [1, 1],
      constraints: [{ id: "total", coef: [1, 1], op: "=", rhs: 100 }],
      lower: [60, 50],
      lowerIds: ["a-min", "b-min"],
    };
    expect(findConflicts(lp).sort()).toEqual(["a-min", "b-min", "total"]);
  });
});

// Typical East African raw materials (per kg, as fed). Prices in KES cents per kg.
const maize: Ingredient = { id: "maize", name: "Maize", pricePerKgMinor: 4000,
  nutrients: { crude_protein_pct: 8.5, me_kcal_kg: 3350, fat_pct: 3.8, fibre_pct: 2.2, calcium_pct: 0.02, phosphorus_pct: 0.28, lysine_pct: 0.26, methionine_pct: 0.18 } };
const soya: Ingredient = { id: "soya", name: "Soya meal", pricePerKgMinor: 9000,
  nutrients: { crude_protein_pct: 44, me_kcal_kg: 2230, fat_pct: 1.5, fibre_pct: 7, calcium_pct: 0.3, phosphorus_pct: 0.65, lysine_pct: 2.7, methionine_pct: 0.6 } };
const bran: Ingredient = { id: "bran", name: "Wheat bran", pricePerKgMinor: 2500,
  nutrients: { crude_protein_pct: 15, me_kcal_kg: 1300, fat_pct: 4, fibre_pct: 11, calcium_pct: 0.1, phosphorus_pct: 1.1, lysine_pct: 0.6, methionine_pct: 0.2 } };
const lime: Ingredient = { id: "lime", name: "Limestone", pricePerKgMinor: 800, nutrients: { calcium_pct: 38 } };

describe("leastCostMix", () => {
  it("two materials and a protein minimum: the textbook Pearson square", () => {
    const r = leastCostMix([maize, soya], [{ nutrient: "crude_protein_pct", min: 20 }]);
    if (r.status !== "optimal") throw new Error(r.status);
    // soya share s: 8.5(1-s) + 44 s = 20 -> s = 11.5 / 35.5
    const soyaKg = r.lines.find((l) => l.id === "soya")!.kgPerTonne;
    expect(soyaKg).toBeCloseTo((11.5 / 35.5) * 1000, 1);
    expect(r.lines.reduce((a, l) => a + l.kgPerTonne, 0)).toBeCloseTo(1000, 6);
    expect(r.nutrients.crude_protein_pct).toBeCloseTo(20, 2);
    expect(r.costPerTonneMinor).toBe(costPerTonneMinor(r.lines, new Map([["maize", 4000], ["soya", 9000]])));
    expect(r.costPerTonneMinor).toBeGreaterThan(4000 * 1000);
  });

  it("no requirement: everything goes to the cheapest material", () => {
    const r = leastCostMix([maize, soya, bran], []);
    if (r.status !== "optimal") throw new Error(r.status);
    expect(r.lines).toEqual([{ id: "bran", name: "Wheat bran", pct: 100, kgPerTonne: 1000 }]);
    expect(r.costPerTonneMinor).toBe(2500 * 1000);
  });

  it("a layers diet with energy, protein, fibre, calcium and inclusion limits", () => {
    const req = [
      { nutrient: "crude_protein_pct" as const, min: 16.5, max: 18 },
      { nutrient: "me_kcal_kg" as const, min: 2700 },
      { nutrient: "fibre_pct" as const, max: 6 },
      { nutrient: "calcium_pct" as const, min: 3.5, max: 4.2 },
    ];
    const r = leastCostMix([maize, soya, { ...bran, maxPct: 15 }, lime], req);
    if (r.status !== "optimal") throw new Error(r.status);
    for (const q of req) expect(meets(r.nutrients[q.nutrient], q), q.nutrient).toBe(true);
    expect(r.lines.find((l) => l.id === "bran")?.pct ?? 0).toBeLessThanOrEqual(15 + 1e-9);
    // no other mix of the same materials on a grid of 1% steps is cheaper and still meets the spec
    let best = Infinity;
    for (let b = 0; b <= 15; b++) for (let l = 0; l <= 15; l++) for (let s = 0; s <= 60; s++) {
      const m = 100 - b - l - s;
      if (m < 0) continue;
      const mix = [{ id: "maize", pct: m }, { id: "soya", pct: s }, { id: "bran", pct: b }, { id: "lime", pct: l }];
      const nu = mixNutrients(mix, [maize, soya, bran, lime]);
      if (req.every((q) => meets(nu[q.nutrient], q))) best = Math.min(best, 10 * (m * 4000 + s * 9000 + b * 2500 + l * 800));
    }
    expect(r.costPerTonneMinor).toBeLessThanOrEqual(best + 1000);
  });

  it("inclusion minimum and maximum are respected", () => {
    const r = leastCostMix([{ ...maize, maxPct: 50 }, { ...soya, minPct: 10 }, bran], []);
    if (r.status !== "optimal") throw new Error(r.status);
    const pct = (id: string) => r.lines.find((l) => l.id === id)?.pct ?? 0;
    expect(pct("soya")).toBeCloseTo(10, 6);
    expect(pct("bran")).toBeCloseTo(90, 6);
    const r2 = leastCostMix([{ ...maize, minPct: 30 }, { ...soya, maxPct: 0 }, { ...bran, maxPct: 40 }], [{ nutrient: "me_kcal_kg", min: 2800 }]);
    if (r2.status !== "optimal") throw new Error(r2.status);
    expect(r2.lines.find((l) => l.id === "soya")).toBeUndefined();
  });

  it("a protein level no material reaches is reported with the clashing rules", () => {
    const r = leastCostMix([maize, soya], [{ nutrient: "crude_protein_pct", min: 50 }, { nutrient: "fat_pct", max: 10 }]);
    expect(r.status).toBe("infeasible");
    if (r.status !== "infeasible") return;
    expect(r.conflicts.map((c) => c.label).sort()).toEqual(["All materials together make 100%", "Crude protein at least 50 %"]);
  });

  it("inclusion limits that cannot add up to 100% are reported", () => {
    const r = leastCostMix([{ ...maize, maxPct: 40 }, { ...soya, maxPct: 30 }, { ...bran, maxPct: 20 }], []);
    if (r.status !== "infeasible") throw new Error(r.status);
    expect(r.conflicts.map((c) => c.label).sort()).toEqual([
      "All materials together make 100%", "Maize at most 40%", "Soya meal at most 30%", "Wheat bran at most 20%"]);
  });

  it("a protein minimum against a soya maximum", () => {
    const r = leastCostMix([maize, { ...soya, maxPct: 10 }, lime], [{ nutrient: "crude_protein_pct", min: 18 }, { nutrient: "calcium_pct", max: 5 }]);
    if (r.status !== "infeasible") throw new Error(r.status);
    expect(r.conflicts.map((c) => c.id).sort()).toEqual(["maxpct:soya", "min:crude_protein_pct", "total"]);
  });

  it("missing nutrient values count as zero and no ingredients is its own answer", () => {
    const r = leastCostMix([lime, maize], [{ nutrient: "me_kcal_kg", min: 3000 }]);
    if (r.status !== "optimal") throw new Error(r.status);
    expect(r.nutrients.me_kcal_kg).toBeGreaterThanOrEqual(3000 - 1);
    expect(leastCostMix([], []).status).toBe("no_ingredients");
  });
});

describe("helpers", () => {
  it("kg per tonne always add up to exactly 1000 with two decimals", () => {
    const lines = toKgPerTonne([{ pct: 100 / 3 }, { pct: 100 / 3 }, { pct: 100 / 3 }, { pct: 0.0000001 }]);
    expect(lines).toHaveLength(3);
    expect(Math.round(lines.reduce((a, l) => a + l.kgPerTonne * 100, 0))).toBe(100000);
    for (const l of lines) expect(Number.isInteger(Math.round(l.kgPerTonne * 100))).toBe(true);
    expect(toKgPerTonne([])).toEqual([]);
  });

  it("cost per bag from cost per tonne, integer minor units", () => {
    expect(costPerBagMinor(5_000_000, 70)).toBe(350_000);
    expect(costPerBagMinor(3_333_333, 50)).toBe(166_667);
  });

  it("meets() checks min and max with a small rounding tolerance", () => {
    expect(meets(17.99, { min: 18 })).toBe(true);
    expect(meets(17.9, { min: 18 })).toBe(false);
    expect(meets(4.3, { max: 4.2 })).toBe(false);
    expect(meets(5, {})).toBe(true);
  });
});
