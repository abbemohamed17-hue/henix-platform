import { describe, expect, it } from "vitest";
import { creditCheck } from "../../lib/credit";
import { customerPrice, tierHints, type CustomerList } from "../../lib/pricing";

describe("creditCheck (same rule as the database)", () => {
  it("80% warns, above 100% blocks, exactly 100% only warns", () => {
    const n = { limit: 10000, used: 5000, overdueDays: 0 };
    expect(creditCheck(n, 2500).state).toBe("ok");
    expect(creditCheck(n, 3500)).toMatchObject({ state: "warn", reasons: ["near_limit"], pct: 85 });
    expect(creditCheck(n, 5000).state).toBe("warn");
    expect(creditCheck(n, 5001)).toMatchObject({ state: "block", reasons: ["over_limit"] });
  });
  it("more than 15 days overdue blocks with a limit, warns without", () => {
    expect(creditCheck({ limit: 100000, used: 0, overdueDays: 15 }, 100).state).toBe("ok");
    expect(creditCheck({ limit: 100000, used: 0, overdueDays: 16 }, 100)).toMatchObject({ state: "block", reasons: ["overdue"] });
    expect(creditCheck({ limit: null, used: 999999, overdueDays: 40 }, 100)).toMatchObject({ state: "warn", reasons: ["overdue"], pct: null });
    expect(creditCheck({ limit: null, used: 999999, overdueDays: 0 }, 100).state).toBe("ok");
  });
  it("a zero limit blocks any credit", () => {
    expect(creditCheck({ limit: 0, used: 0, overdueDays: 0 }, 1).state).toBe("block");
    expect(creditCheck({ limit: 0, used: 0, overdueDays: 0 }, 0).state).toBe("ok");
  });
});

describe("customerPrice (same rule as _customer_price)", () => {
  const list: CustomerList = {
    items: { dairy: 2300 },
    tiers: [
      { product_id: "dairy", min_bags: 100, price_minor: 2100, percent_off: null },
      { product_id: null, min_bags: 50, price_minor: null, percent_off: 5 },
    ],
  };
  it("list price, tiers by quantity, normal price as fallback", () => {
    expect(customerPrice(2500, null, "dairy", 500)).toBe(2500);
    expect(customerPrice(2500, list, "dairy", 10)).toBe(2300);
    expect(customerPrice(2500, list, "dairy", 60)).toBe(2185);
    expect(customerPrice(2500, list, "dairy", 100)).toBe(2100);
    expect(customerPrice(2000, list, "layers", 10)).toBe(2000);
    expect(customerPrice(2000, list, "layers", 50)).toBe(1900);
    expect(customerPrice(1999, list, "layers", 50)).toBe(1899); // rounds down
  });
  it("tier hints list only tiers that lower the price", () => {
    expect(tierHints(2500, list, "dairy")).toEqual([{ min_bags: 50, price_minor: 2185 }, { min_bags: 100, price_minor: 2100 }]);
    expect(tierHints(2500, null, "dairy")).toEqual([]);
  });
});
