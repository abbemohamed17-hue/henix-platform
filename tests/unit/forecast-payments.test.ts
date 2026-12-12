import { describe, expect, it } from "vitest";
import { weeklyAverage, withRunning, type ForecastRow } from "@/lib/forecast";
import { methodsFor, needsReference, referenceKey, methodWithRef } from "@/lib/payments";
import { statementWhatsappText } from "@/lib/statement";

const row = (bucket: number, inn: number, out: number): ForecastRow => ({
  bucket, starts_on: null, ends_on: "2026-12-12", currency: "USD", money_in_minor: String(inn), money_out_minor: out, invoices: 0, planned: 0 });

describe("cash forecast running total", () => {
  it("starts from cash now and adds each week's net; late money can be left out", () => {
    const rows = [row(2, 0, 4000), row(0, 5000, 1000), row(1, 10000, 0)];
    expect(withRunning(rows, 2000).map((r) => [r.bucket, r.net, r.running])).toEqual([[0, 4000, 6000], [1, 10000, 16000], [2, -4000, 12000]]);
    const noLate = withRunning(rows, 2000, false);
    expect(noLate.map((r) => r.running)).toEqual([2000, 12000, 8000]);
    expect(noLate[0].counted).toBe(false);
  });
  it("weekly average of real expenses", () => {
    expect(weeklyAverage([{ total_minor: "8000" }, { total_minor: 8000 }])).toBe(2000);
    expect(weeklyAverage([])).toBe(0);
  });
});

describe("payment methods and references", () => {
  it("offers the mobile money of the branch's country", () => {
    expect(methodsFor("USD")).toEqual(["cash", "evc_plus", "zaad", "edahab", "bank"]);
    expect(methodsFor("KES")).toEqual(["cash", "mpesa", "bank"]);
  });
  it("mobile money needs a reference; references compare without spaces and case", () => {
    expect(["evc_plus", "zaad", "edahab", "mpesa"].every(needsReference)).toBe(true);
    expect(needsReference("cash") || needsReference("bank") || needsReference("mobile_money")).toBe(false);
    expect(referenceKey(" ab 12c ")).toBe(referenceKey("AB12C"));
    expect(methodWithRef("evc_plus", "X1")).toBe("EVC Plus · X1");
  });
});

describe("statement WhatsApp text", () => {
  it("names the period, opening and closing balance and the page link", () => {
    const s = statementWhatsappText({ customer: "Farm A", branch: "Mogadishu", from: "2026-11-01", to: "2026-11-30",
      currency: "USD", opening: 5000, closing: 12550, pageUrl: "https://x/c/tok" });
    expect(s).toContain("Farm A");
    expect(s).toContain("2026-11-01 to 2026-11-30");
    expect(s).toContain("$50.00");
    expect(s).toContain("$125.50");
    expect(s).toContain("https://x/c/tok");
    expect(statementWhatsappText({ customer: "B", branch: "M", from: "a", to: "b", currency: "KES", opening: 0, closing: -100 }))
      .toContain("we owe you KES 1.00");
  });
});
