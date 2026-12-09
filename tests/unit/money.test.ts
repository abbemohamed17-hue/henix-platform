import { describe, expect, it } from "vitest";
import { toMinor } from "../../lib/money";

describe("toMinor", () => {
  it("plain amounts", () => {
    expect(toMinor("12")).toBe(1200);
    expect(toMinor("12.5")).toBe(1250);
    expect(toMinor("12.50")).toBe(1250);
    expect(toMinor(" 0.07 ")).toBe(7);
    expect(toMinor(12.1)).toBe(1210);
  });
  it("a comma is a thousands separator only in groups of three", () => {
    expect(toMinor("1,250")).toBe(125000);
    expect(toMinor("1,200.00")).toBe(120000);
    expect(toMinor("1,200,000.5")).toBe(120000050);
  });
  it("a single comma and one or two digits is a decimal point", () => {
    expect(toMinor("12,50")).toBe(1250);
    expect(toMinor("12,5")).toBe(1250);
    expect(toMinor("0,99")).toBe(99);
  });
  it("anything else is refused", () => {
    for (const bad of ["", "abc", "1,2,3", "12,500,0", "1,23.45", "12,345,6", "1.005", "-5", "1,,000", ",50", "12.", "1 2e3"]) expect(toMinor(bad), bad).toBeNull();
    expect(toMinor(null)).toBeNull();
    expect(toMinor(-1)).toBeNull();
    expect(toMinor(Number.NaN)).toBeNull();
  });
  it("refuses more than 10,000,000.00", () => {
    expect(toMinor("10000000")).toBe(1_000_000_000);
    expect(toMinor("10000000.01")).toBeNull();
    expect(toMinor("90071992547409")).toBeNull();
    expect(toMinor(1e12)).toBeNull();
  });
});
