// KRA eTIMS (OSCU, Online Sales Control Unit): sales invoice payload builder and settings. Pure: no I/O.
//
// Sources (checked 2026-12):
// * OSCU Specification Document v2.0, KRA:
//   https://www.kra.go.ke/images/publications/OSCU_Specification_Document_v2.0.pdf
//   - base URL test https://etims-api-sbx.kra.go.ke/etims-api/ , production https://etims-api.kra.go.ke/etims-api/
//   - initialise device: POST selectInitOsdcInfo { tin, bhfId, dvcSrlNo } -> data.info.{ sdcId, mrcNo, cmcKey }
//   - save a sale: POST saveTrnsSalesOsdc (TrnsSalesSaveWrReq) with tin, bhfId, cmcKey, trdInvcNo, invcNo,
//     orgInvcNo, custTin, custNm, salesTyCd, rcptTyCd, pmtTyCd, salesSttsCd, cfmDt (yyyyMMddHHmmss),
//     salesDt (yyyyMMdd), totItemCnt, taxblAmtA..E, taxRtA..E, taxAmtA..E, totTaxblAmt, totTaxAmt, totAmt,
//     prchrAcptcYn, remark, regrId/regrNm/modrId/modrNm, receipt{...}, itemList[{ itemSeq, itemCd, itemClsCd,
//     itemNm, bcd, pkgUnitCd, pkg, qtyUnitCd, qty, prc, splyAmt, dcRt, dcAmt, isrccCd, isrccNm, isrcRt,
//     isrcAmt, taxTyCd, taxblAmt, taxAmt, totAmt }]
//   - answer: resultCd "000" = success; data { curRcptNo, totRcptNo, intrlData, rcptSign, sdcDateTime }
//   - tax types: A exempt, B 16% VAT, C 0% (zero rated), D non-VAT, E 8%
// * TIS for OSCU/VSCU technical specifications v2.0:
//   https://www.kra.go.ke/images/publications/TIS-for-OSCU--VSCU-Technical-Specifications-v2.0.pdf
// * Sign-up steps (OSCU/VSCU): https://www.kra.go.ke/images/publications/OSCU_VSCU_Step-by-Step_Guide-on-how-to-sign-up.pdf
// The spec lists tin/bhfId/cmcKey as request fields; integrators also send them as HTTP headers. We send both.
// Prices on the Henix invoice include VAT, so taxblAmt is the amount with tax and taxAmt = amount * r / (100 + r).

export const TAX_RATES = { A: 0, B: 16, C: 0, D: 0, E: 8 } as const;
export type TaxType = keyof typeof TAX_RATES;
export const TAX_TYPE_LABEL: Record<TaxType, string> = {
  A: "A - Exempt", B: "B - VAT 16%", C: "C - Zero rated 0%", D: "D - Non-VAT", E: "E - VAT 8%",
};
export const isTaxType = (v: unknown): v is TaxType => typeof v === "string" && v in TAX_RATES;

// Code list values (KRA code list, fetched by selectCodes). Feed is sold in bags.
export const PKG_UNIT = "BG"; // packaging unit: bag
export const QTY_UNIT = "BG"; // quantity unit: bag
export const RECEIPT_TYPE_SALE = "S";
export const SALES_TYPE_NORMAL = "N";
export const SALES_STATUS_APPROVED = "02";
export const PAY_CASH = "01";
export const PAY_CREDIT = "02";

export type EtimsConfig = {
  tin: string; bhfId: string; cmcKey: string; deviceSerial: string; baseUrl: string;
  branchCode: string; since: string; sdcId: string | null; mrcNo: string | null; user: string; production: boolean;
};

/**
 * Settings from the environment. Off unless ETIMS_ENABLED=1 and every required value is there:
 * ETIMS_PIN (KRA PIN, e.g. P051234567X), ETIMS_BRANCH_ID (KRA branch id, "00" = head office),
 * ETIMS_DEVICE_SERIAL (OSCU serial KRA approved), ETIMS_CMC_KEY (from selectInitOsdcInfo),
 * ETIMS_START_DATE (yyyy-mm-dd: invoices from this day on are sent; older ones never).
 * Optional: ETIMS_ENV=sandbox|production (default sandbox), ETIMS_BASE_URL (overrides ETIMS_ENV),
 * ETIMS_BRANCH_CODE (Henix branch, default NGO), ETIMS_SDC_ID and ETIMS_MRC_NO (printed on the invoice),
 * ETIMS_USER (regrId/modrId, default henix).
 */
export function etimsConfig(env: Record<string, string | undefined>): { on: true; cfg: EtimsConfig } | { on: false; reason: string } {
  const v = (k: string) => (env[k] ?? "").trim();
  if (v("ETIMS_ENABLED") !== "1") return { on: false, reason: "off" };
  const missing = ["ETIMS_PIN", "ETIMS_BRANCH_ID", "ETIMS_DEVICE_SERIAL", "ETIMS_CMC_KEY", "ETIMS_START_DATE"].filter((k) => !v(k));
  if (missing.length) return { on: false, reason: `missing ${missing.join(", ")}` };
  if (!/^[A-Z]\d{9}[A-Z]$/.test(v("ETIMS_PIN").toUpperCase())) return { on: false, reason: "ETIMS_PIN is not a KRA PIN" };
  if (!/^\d{2}$/.test(v("ETIMS_BRANCH_ID"))) return { on: false, reason: "ETIMS_BRANCH_ID must be two digits" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v("ETIMS_START_DATE"))) return { on: false, reason: "ETIMS_START_DATE must be yyyy-mm-dd" };
  const production = v("ETIMS_ENV") === "production";
  const baseUrl = (v("ETIMS_BASE_URL") || (production ? "https://etims-api.kra.go.ke/etims-api" : "https://etims-api-sbx.kra.go.ke/etims-api")).replace(/\/+$/, "");
  if (!baseUrl.startsWith("https://")) return { on: false, reason: "ETIMS_BASE_URL must be https" };
  return {
    on: true,
    cfg: {
      tin: v("ETIMS_PIN").toUpperCase(), bhfId: v("ETIMS_BRANCH_ID"), cmcKey: v("ETIMS_CMC_KEY"),
      deviceSerial: v("ETIMS_DEVICE_SERIAL"), baseUrl, branchCode: (v("ETIMS_BRANCH_CODE") || "NGO").toUpperCase(),
      since: v("ETIMS_START_DATE"), sdcId: v("ETIMS_SDC_ID") || null, mrcNo: v("ETIMS_MRC_NO") || null,
      user: (v("ETIMS_USER") || "henix").slice(0, 20), production,
    },
  };
}

export type EtimsLine = { name: string; itemCode: string | null; classCode: string | null; taxType: string | null; bags: number; unitPriceMinor: number };
export type EtimsInvoice = {
  invcNo: number; number: string; issuedOn: string; confirmedAt: Date;
  customerName: string; customerPin: string | null; termsDays: number; totalMinor: number; lines: EtimsLine[];
};

const amt = (minor: number) => Math.round(minor) / 100;
const pad = (n: number) => String(n).padStart(2, "0");
/** Kenya time (UTC+3, no daylight saving) as yyyyMMddHHmmss. */
export function kenyaStamp(d: Date): string {
  const k = new Date(d.getTime() + 3 * 3600_000);
  return `${k.getUTCFullYear()}${pad(k.getUTCMonth() + 1)}${pad(k.getUTCDate())}${pad(k.getUTCHours())}${pad(k.getUTCMinutes())}${pad(k.getUTCSeconds())}`;
}
/** Tax inside a VAT-inclusive amount, in minor units. */
export const taxInside = (minor: number, t: TaxType) => Math.round((minor * TAX_RATES[t]) / (100 + TAX_RATES[t]));

/** The saveTrnsSalesOsdc body for one invoice, or the reason it cannot be sent yet. */
export function buildSalesPayload(cfg: Pick<EtimsConfig, "tin" | "bhfId" | "cmcKey" | "user">, inv: EtimsInvoice):
  { ok: true; payload: Record<string, unknown> } | { ok: false; error: string } {
  if (!inv.lines.length) return { ok: false, error: "the invoice has no lines" };
  const missing = inv.lines.filter((l) => !l.itemCode || !isTaxType(l.taxType)).map((l) => l.name);
  if (missing.length) return { ok: false, error: `set the eTIMS item code and tax type on /products for: ${missing.join(", ")}` };
  const sum = inv.lines.reduce((a, l) => a + l.bags * l.unitPriceMinor, 0);
  if (sum !== inv.totalMinor) return { ok: false, error: `lines (${sum}) do not add up to the invoice total (${inv.totalMinor})` };

  const by: Record<TaxType, { taxbl: number; tax: number }> = { A: { taxbl: 0, tax: 0 }, B: { taxbl: 0, tax: 0 }, C: { taxbl: 0, tax: 0 }, D: { taxbl: 0, tax: 0 }, E: { taxbl: 0, tax: 0 } };
  const itemList = inv.lines.map((l, i) => {
    const t = l.taxType as TaxType;
    const total = l.bags * l.unitPriceMinor;
    const tax = taxInside(total, t);
    by[t].taxbl += total;
    by[t].tax += tax;
    return {
      itemSeq: i + 1, itemCd: l.itemCode, itemClsCd: l.classCode, itemNm: l.name.slice(0, 200), bcd: null,
      pkgUnitCd: PKG_UNIT, pkg: l.bags, qtyUnitCd: QTY_UNIT, qty: l.bags, prc: amt(l.unitPriceMinor),
      splyAmt: amt(total), dcRt: 0, dcAmt: 0, isrccCd: null, isrccNm: null, isrcRt: null, isrcAmt: null,
      taxTyCd: t, taxblAmt: amt(total), taxAmt: amt(tax), totAmt: amt(total),
    };
  });
  const totTax = Object.values(by).reduce((a, x) => a + x.tax, 0);
  const cfmDt = kenyaStamp(inv.confirmedAt);
  const pin = inv.customerPin && /^[A-Z]\d{9}[A-Z]$/i.test(inv.customerPin) ? inv.customerPin.toUpperCase() : null;
  const payload: Record<string, unknown> = {
    tin: cfg.tin, bhfId: cfg.bhfId, cmcKey: cfg.cmcKey,
    trdInvcNo: inv.number, invcNo: inv.invcNo, orgInvcNo: 0,
    custTin: pin, custNm: inv.customerName.slice(0, 60),
    salesTyCd: SALES_TYPE_NORMAL, rcptTyCd: RECEIPT_TYPE_SALE, pmtTyCd: inv.termsDays > 0 ? PAY_CREDIT : PAY_CASH,
    salesSttsCd: SALES_STATUS_APPROVED, cfmDt, salesDt: inv.issuedOn.replace(/-/g, ""),
    stockRlsDt: cfmDt, cnclReqDt: null, cnclDt: null, rfdDt: null, rfdRsnCd: null,
    totItemCnt: itemList.length,
    taxblAmtA: amt(by.A.taxbl), taxblAmtB: amt(by.B.taxbl), taxblAmtC: amt(by.C.taxbl), taxblAmtD: amt(by.D.taxbl), taxblAmtE: amt(by.E.taxbl),
    taxRtA: TAX_RATES.A, taxRtB: TAX_RATES.B, taxRtC: TAX_RATES.C, taxRtD: TAX_RATES.D, taxRtE: TAX_RATES.E,
    taxAmtA: amt(by.A.tax), taxAmtB: amt(by.B.tax), taxAmtC: amt(by.C.tax), taxAmtD: amt(by.D.tax), taxAmtE: amt(by.E.tax),
    totTaxblAmt: amt(inv.totalMinor), totTaxAmt: amt(totTax), totAmt: amt(inv.totalMinor),
    prchrAcptcYn: "N", remark: null,
    regrId: cfg.user, regrNm: cfg.user, modrId: cfg.user, modrNm: cfg.user,
    receipt: { custTin: pin, custMblNo: null, rcptPbctDt: cfmDt, trdeNm: null, adrs: null, topMsg: null, btmMsg: null, prchrAcptcYn: "N" },
    itemList,
  };
  return { ok: true, payload };
}

export type EtimsReceipt = { rcpt_no: number; total_rcpt_no: number | null; intrl_data: string; rcpt_sign: string; sdc_datetime: string | null };

/** Read KRA's answer. resultCd "000" with a receipt number and signature = sent. */
export function parseSalesResponse(json: unknown): { ok: true; receipt: EtimsReceipt } | { ok: false; error: string } {
  const r = (json && typeof json === "object" ? json : {}) as Record<string, unknown>;
  const code = String(r.resultCd ?? "");
  if (code !== "000") return { ok: false, error: `KRA ${code || "?"}: ${String(r.resultMsg ?? "no message").slice(0, 300)}` };
  const d = (r.data && typeof r.data === "object" ? r.data : {}) as Record<string, unknown>;
  const no = Number(d.curRcptNo);
  if (!Number.isFinite(no) || !d.rcptSign) return { ok: false, error: "KRA answered 000 without a receipt number or signature" };
  return {
    ok: true,
    receipt: {
      rcpt_no: no, total_rcpt_no: Number.isFinite(Number(d.totRcptNo)) ? Number(d.totRcptNo) : null,
      intrl_data: String(d.intrlData ?? ""), rcpt_sign: String(d.rcptSign), sdc_datetime: d.sdcDateTime ? String(d.sdcDateTime) : null,
    },
  };
}

/**
 * Text of the QR printed on the invoice: KRA's receipt check page with PIN + branch + signature, as
 * KRA-approved integrations print it. Confirm the address in the KRA sandbox before going live.
 */
export function receiptQr(cfg: Pick<EtimsConfig, "tin" | "bhfId" | "production">, rcptSign: string): string {
  const host = cfg.production ? "https://etims.kra.go.ke" : "https://etims-sbx.kra.go.ke";
  return `${host}/common/link/etims/receipt/indexEtimsReceiptData?Data=${cfg.tin}${cfg.bhfId}${rcptSign}`;
}

/** Group 16 characters of the signature/internal data in 4s for print, like an ETR receipt. */
export const group4 = (s: string | null | undefined) => (s ?? "").replace(/(.{4})(?=.)/g, "$1-");
