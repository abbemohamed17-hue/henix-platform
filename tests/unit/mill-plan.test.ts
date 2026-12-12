import { describe, expect, it } from "vitest";
import {
  bagsToMake, cheapest, costPerBag, daysLeft, divHalfUp, hundredths, margin, marginAlert, perDay, rawNeeds, suggestQty,
} from "@/lib/mill-plan";

describe("rounding helpers", () => {
  it("reads decimals exactly and rounds half up", () => {
    expect(hundredths("12.5")).toBe(1250n);
    expect(hundredths(70)).toBe(7000n);
    expect(hundredths("0.125")).toBe(13n);
    expect(hundredths(null)).toBe(0n);
    expect(divHalfUp(5n, 2n)).toBe(3n);
    expect(divHalfUp(4n, 2n)).toBe(2n);
    expect(divHalfUp(149n, 100n)).toBe(1n);
    expect(divHalfUp(150n, 100n)).toBe(2n);
    expect(divHalfUp(-5n, 2n)).toBe(-2n);   // -2.5 -> -2 (half up)
    expect(divHalfUp(-7n, 2n)).toBe(-3n);   // -3.5 -> -3
  });
});

describe("D1 cost per bag", () => {
  const lines = [{ materialId: "maize", kgPerTonne: 600 }, { materialId: "soya", kgPerTonne: "400" }];
  it("adds kg per tonne x bag kg x price per kg", () => {
    // 70 kg bag: 42 kg maize at 40.00 + 28 kg soya at 60.00 = 1680.00 + 1680.00 KES
    const r = costPerBag(lines, 70, (m) => (m === "maize" ? 4000 : 6000));
    expect(r).toEqual({ costMinor: 336000, missing: [], totalKgPerTonne: 1000 });
  });
  it("rounds the bag cost once, half up", () => {
    // 50 kg x 333.33/1000 = 16.6665 kg at 0.03 = 0.499995 -> 0 ; at 3 minor = 49.9995 -> 50
    expect(costPerBag([{ materialId: "a", kgPerTonne: "333.33" }], 50, () => 3).costMinor).toBe(50);
    // 1 kg bag, 500 kg/t at 1 minor/kg = 0.5 -> 1
    expect(costPerBag([{ materialId: "a", kgPerTonne: 500 }], 1, () => 1).costMinor).toBe(1);
  });
  it("a missing price leaves the cost unknown and names the material", () => {
    const r = costPerBag(lines, 70, (m) => (m === "maize" ? 4000 : null));
    expect(r.costMinor).toBeNull();
    expect(r.missing).toEqual(["soya"]);
    expect(costPerBag([], 70, () => 1).costMinor).toBeNull();
  });
  it("margin and alert against the threshold", () => {
    const m = margin(400000, 336000)!;
    expect(m).toEqual({ marginMinor: 64000, pct: 16 });
    expect(marginAlert(m, 15)).toBe(false);
    expect(marginAlert(m, 20)).toBe(true);
    expect(margin(300000, 336000)!.pct).toBe(-12);
    expect(margin(0, 100)).toBeNull();
    expect(margin(100, null)).toBeNull();
    expect(marginAlert(null, 15)).toBe(false);
    expect(margin(3, 2)!.pct).toBe(33.3);
    expect(margin(3, 1)!.pct).toBe(66.7);
  });
});

describe("D2 production plan", () => {
  it("bags to make = open orders + target - stock, never below zero", () => {
    expect(bagsToMake({ productId: "p", openBags: 120, targetBags: 50, stockBags: 30 })).toBe(140);
    expect(bagsToMake({ productId: "p", openBags: 10, targetBags: 0, stockBags: 300 })).toBe(0);
    expect(bagsToMake({ productId: "p", openBags: 0, targetBags: 20, stockBags: -5 })).toBe(20);
  });
  it("expands bags into raw kg and shows shortages", () => {
    const needs = rawNeeds([
      { bags: 100, bagSizeKg: 70, lines: [{ materialId: "maize", kgPerTonne: 600 }, { materialId: "soya", kgPerTonne: 400 }] },
      { bags: 50, bagSizeKg: 50, lines: [{ materialId: "maize", kgPerTonne: 700 }] },
      { bags: 0, bagSizeKg: 50, lines: [{ materialId: "lime", kgPerTonne: 30 }] },
    ], (m) => ({ maize: 5000, soya: 3000 } as Record<string, number>)[m] ?? 0);
    expect(needs).toEqual([
      { materialId: "maize", needKg: 4200 + 1750, haveKg: 5000, shortKg: 950 },
      { materialId: "soya", needKg: 2800, haveKg: 3000, shortKg: 0 },
    ]);
  });
});

describe("D4 days left and purchase suggestion", () => {
  it("days left from the last 30 days", () => {
    expect(daysLeft(3000, 3000)).toBe(30);
    expect(daysLeft(1000, 3000)).toBe(10);
    expect(daysLeft(999, 3000)).toBe(9);   // whole days, never rounded up
    expect(daysLeft(0, 3000)).toBe(0);
    expect(daysLeft(-10, 3000)).toBe(0);
    expect(daysLeft(500, 0)).toBeNull();
    expect(daysLeft(70, 7, 7)).toBe(70);
    expect(perDay(3000)).toBe(100);
    expect(perDay(100)).toBe(3.3);
  });
  it("suggests enough to cover N days, rounded up to whole kg", () => {
    expect(suggestQty(1000, 3000, 14)).toBe(400);     // need 1400
    expect(suggestQty(5000, 3000, 14)).toBe(0);
    expect(suggestQty(0, 100, 14)).toBe(47);          // 46.67 -> 47
    expect(suggestQty(-50, 100, 14)).toBe(47);
    expect(suggestQty(0, 0, 14)).toBe(0);
  });
  it("cheapest offer in the branch currency only", () => {
    const o = (s: string, p: number, c = "KES", d = "2026-12-01") => ({ supplierId: s, supplier: s, priceMinor: p, currency: c, pricedOn: d, leadDays: null });
    expect(cheapest([o("a", 4000), o("b", 3900), o("c", 10, "USD")], "KES")?.supplierId).toBe("b");
    expect(cheapest([o("a", 4000, "KES", "2026-11-01"), o("b", 4000, "KES", "2026-12-05")], "KES")?.supplierId).toBe("b");
    expect(cheapest([o("c", 10, "USD")], "KES")).toBeNull();
  });
});
