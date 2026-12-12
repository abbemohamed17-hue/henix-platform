import { describe, expect, it } from "vitest";
import { buildSalesPayload, etimsConfig, group4, kenyaStamp, parseSalesResponse, receiptQr, taxInside, type EtimsInvoice } from "@/lib/etims";

const cfg = { tin: "P051234567X", bhfId: "00", cmcKey: "CMCKEY123", user: "henix" };
const inv = (over: Partial<EtimsInvoice> = {}): EtimsInvoice => ({
  invcNo: 7, number: "INV-NGO-2026-0012", issuedOn: "2026-12-10", confirmedAt: new Date("2026-12-10T09:15:30Z"),
  customerName: "Nairobi Hills Poultry", customerPin: null, termsDays: 30, totalMinor: 1_460_000,
  lines: [
    { name: "Dairy Meal 70kg", itemCode: "KE2BGBG0000001", classCode: "10121500", taxType: "B", bags: 3, unitPriceMinor: 320_000 },
    { name: "Layers Mash 50kg", itemCode: "KE2BGBG0000002", classCode: "10121500", taxType: "A", bags: 2, unitPriceMinor: 250_000 },
  ],
  ...over,
});

// Golden payload: field names and order of TrnsSalesSaveWrReq in the KRA OSCU Specification v2.0
// (section 3.3.6, saveTrnsSalesOsdc), with Henix values. VAT-inclusive prices: 9,600.00 at 16% holds 1,324.14.
const GOLDEN = {
  tin: "P051234567X", bhfId: "00", cmcKey: "CMCKEY123",
  trdInvcNo: "INV-NGO-2026-0012", invcNo: 7, orgInvcNo: 0, custTin: null, custNm: "Nairobi Hills Poultry",
  salesTyCd: "N", rcptTyCd: "S", pmtTyCd: "02", salesSttsCd: "02", cfmDt: "20261210121530", salesDt: "20261210",
  stockRlsDt: "20261210121530", cnclReqDt: null, cnclDt: null, rfdDt: null, rfdRsnCd: null, totItemCnt: 2,
  taxblAmtA: 5000, taxblAmtB: 9600, taxblAmtC: 0, taxblAmtD: 0, taxblAmtE: 0,
  taxRtA: 0, taxRtB: 16, taxRtC: 0, taxRtD: 0, taxRtE: 8,
  taxAmtA: 0, taxAmtB: 1324.14, taxAmtC: 0, taxAmtD: 0, taxAmtE: 0,
  totTaxblAmt: 14600, totTaxAmt: 1324.14, totAmt: 14600, prchrAcptcYn: "N", remark: null,
  regrId: "henix", regrNm: "henix", modrId: "henix", modrNm: "henix",
  receipt: { custTin: null, custMblNo: null, rcptPbctDt: "20261210121530", trdeNm: null, adrs: null, topMsg: null, btmMsg: null, prchrAcptcYn: "N" },
  itemList: [
    { itemSeq: 1, itemCd: "KE2BGBG0000001", itemClsCd: "10121500", itemNm: "Dairy Meal 70kg", bcd: null, pkgUnitCd: "BG", pkg: 3,
      qtyUnitCd: "BG", qty: 3, prc: 3200, splyAmt: 9600, dcRt: 0, dcAmt: 0, isrccCd: null, isrccNm: null, isrcRt: null, isrcAmt: null,
      taxTyCd: "B", taxblAmt: 9600, taxAmt: 1324.14, totAmt: 9600 },
    { itemSeq: 2, itemCd: "KE2BGBG0000002", itemClsCd: "10121500", itemNm: "Layers Mash 50kg", bcd: null, pkgUnitCd: "BG", pkg: 2,
      qtyUnitCd: "BG", qty: 2, prc: 2500, splyAmt: 5000, dcRt: 0, dcAmt: 0, isrccCd: null, isrccNm: null, isrcRt: null, isrcAmt: null,
      taxTyCd: "A", taxblAmt: 5000, taxAmt: 0, totAmt: 5000 },
  ],
};

describe("eTIMS sales payload", () => {
  it("matches the golden JSON", () => {
    const r = buildSalesPayload(cfg, inv());
    expect(r.ok).toBe(true);
    if (r.ok) expect(JSON.parse(JSON.stringify(r.payload))).toEqual(GOLDEN);
  });
  it("cash sale, customer PIN and 8% tax", () => {
    const r = buildSalesPayload(cfg, inv({ termsDays: 0, customerPin: "a123456789z", totalMinor: 108_000,
      lines: [{ name: "Calf Pellets", itemCode: "X1", classCode: null, taxType: "E", bags: 1, unitPriceMinor: 108_000 }] }));
    expect(r.ok && r.payload).toMatchObject({ pmtTyCd: "01", custTin: "A123456789Z", taxblAmtE: 1080, taxAmtE: 80, totTaxAmt: 80, totAmt: 1080 });
  });
  it("blocks invoices whose products lack codes, or whose lines do not add up", () => {
    const missing = buildSalesPayload(cfg, inv({ lines: [{ ...inv().lines[0], itemCode: null }, inv().lines[1]] }));
    expect(missing).toEqual({ ok: false, error: "set the eTIMS item code and tax type on /products for: Dairy Meal 70kg" });
    expect(buildSalesPayload(cfg, inv({ lines: [{ ...inv().lines[0], taxType: "Z" }, inv().lines[1]] })).ok).toBe(false);
    expect(buildSalesPayload(cfg, inv({ totalMinor: 1 })).ok).toBe(false);
    expect(buildSalesPayload(cfg, inv({ lines: [] })).ok).toBe(false);
  });
  it("tax inside an inclusive price is rounded in minor units", () => {
    expect(taxInside(960_000, "B")).toBe(132_414);
    expect(taxInside(116, "B")).toBe(16);
    expect(taxInside(500, "A")).toBe(0);
    expect(kenyaStamp(new Date("2026-12-31T22:00:00Z"))).toBe("20270101010000");
  });
});

describe("KRA answer and settings", () => {
  it("reads a success answer and refuses errors", () => {
    const ok = { resultCd: "000", resultMsg: "It is succeeded", resultDt: "20261210121531",
      data: { curRcptNo: 15, totRcptNo: 20, intrlData: "LGQSU2DVYAXTA6WTGEHPUVJLVQ", rcptSign: "SXX2PB4BX2A3DDS4", sdcDateTime: "20261210121531" } };
    expect(parseSalesResponse(ok)).toEqual({ ok: true, receipt: { rcpt_no: 15, total_rcpt_no: 20, intrl_data: "LGQSU2DVYAXTA6WTGEHPUVJLVQ", rcpt_sign: "SXX2PB4BX2A3DDS4", sdc_datetime: "20261210121531" } });
    expect(parseSalesResponse({ resultCd: "910", resultMsg: "Request parameter error" })).toEqual({ ok: false, error: "KRA 910: Request parameter error" });
    expect(parseSalesResponse({ resultCd: "000", data: {} }).ok).toBe(false);
    expect(parseSalesResponse(null).ok).toBe(false);
  });
  it("prints the receipt QR and groups the signature", () => {
    expect(receiptQr({ ...cfg, production: false }, "SXX2PB4BX2A3DDS4"))
      .toBe("https://etims-sbx.kra.go.ke/common/link/etims/receipt/indexEtimsReceiptData?Data=P051234567X00SXX2PB4BX2A3DDS4");
    expect(group4("SXX2PB4BX2A3DDS4")).toBe("SXX2-PB4B-X2A3-DDS4");
  });
  it("is off unless switched on with every KRA value", () => {
    expect(etimsConfig({})).toEqual({ on: false, reason: "off" });
    const full = { ETIMS_ENABLED: "1", ETIMS_PIN: "p051234567x", ETIMS_BRANCH_ID: "00", ETIMS_DEVICE_SERIAL: "HENIX01", ETIMS_CMC_KEY: "K", ETIMS_START_DATE: "2027-01-01" };
    expect(etimsConfig({ ...full, ETIMS_CMC_KEY: "" })).toEqual({ on: false, reason: "missing ETIMS_CMC_KEY" });
    expect(etimsConfig({ ...full, ETIMS_PIN: "123" }).on).toBe(false);
    expect(etimsConfig({ ...full, ETIMS_BASE_URL: "http://x" }).on).toBe(false);
    const on = etimsConfig(full);
    expect(on.on && on.cfg).toMatchObject({ tin: "P051234567X", branchCode: "NGO", baseUrl: "https://etims-api-sbx.kra.go.ke/etims-api", production: false });
    const prod = etimsConfig({ ...full, ETIMS_ENV: "production" });
    expect(prod.on && prod.cfg.baseUrl).toBe("https://etims-api.kra.go.ke/etims-api");
  });
});
