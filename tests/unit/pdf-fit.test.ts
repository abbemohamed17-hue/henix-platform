import { describe, expect, it } from "vitest";
import { fitText } from "../../lib/pdf/fit";

const w = (s: string) => s.length * 6; // 6 points per character

describe("fitText", () => {
  it("keeps text that fits", () => {
    expect(fitText("Paid", w, 100)).toBe("Paid");
  });
  it("cuts long labels so they never reach the amount", () => {
    const out = fitText("Refunded 2026-12-09 Refund: long correction reason here", w, 120);
    expect(out.endsWith("...")).toBe(true);
    expect(w(out)).toBeLessThanOrEqual(120);
  });
});
