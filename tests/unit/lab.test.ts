import { describe, expect, it } from "vitest";
import { certificateRows, labFailures, parseLabValue, recallMessage, verdict, type Certificate } from "@/lib/lab";

const limits = { max_moisture_pct: "13", max_aflatoxin_ppb: 10, min_protein_pct: 16 };

describe("lab limits", () => {
  it("names every value outside a limit and ignores missing values", () => {
    expect(labFailures({ protein_pct: 18, moisture_pct: 12, aflatoxin_ppb: 4 }, limits)).toEqual([]);
    expect(labFailures({ protein_pct: 15, moisture_pct: "14.5", aflatoxin_ppb: 25 }, limits)).toEqual([
      "moisture 14.5% is above the limit 13%", "aflatoxin 25 ppb is above the limit 10 ppb", "protein 15% is below the minimum 16%"]);
    expect(labFailures({ moisture_pct: 20 }, { max_moisture_pct: null, max_aflatoxin_ppb: null, min_protein_pct: null })).toEqual([]);
    // exactly on the limit passes
    expect(labFailures({ moisture_pct: 13, aflatoxin_ppb: 10, protein_pct: 16 }, limits)).toEqual([]);
  });

  it("reads phone input", () => {
    expect(parseLabValue("12,5")).toBe(12.5);
    expect(parseLabValue("")).toBeNull();
    expect(parseLabValue("abc")).toBeNaN();
    expect(parseLabValue("101")).toBeNaN();
    expect(parseLabValue("250", 10000)).toBe(250);
  });

  it("builds the recall message and the certificate verdict", () => {
    expect(recallMessage({ customer: "Farm A", product: "Dairy Meal", lotNo: "L-1", bags: 1, branch: "Mogadishu" }))
      .toContain("lot L-1 (1 bag delivered");
    const c: Certificate = { lot_no: "L-1", batch_no: null, branch: "MOG", product: "Dairy", bag_size_kg: 70, produced_on: "2026-12-01",
      received_on: "2026-12-01", result: { tested_on: "2026-12-02", lab: null, source: "lot", protein_pct: 15, moisture_pct: 12 },
      limits, failures: ["protein"], hold: "on_hold", pass: false };
    expect(verdict(c)).toBe("ON HOLD");
    expect(certificateRows(c)[0]).toEqual(["Crude protein", "15 %", "min 16 %", "OUT"]);
    expect(certificateRows(c)[1][3]).toBe("OK");
    expect(verdict({ ...c, result: null, pass: null })).toBe("NO LAB RESULT YET");
  });
});
