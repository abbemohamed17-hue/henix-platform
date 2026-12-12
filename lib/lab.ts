// Lab results, holds, complaints and the certificate of analysis: pure helpers shared by screens,
// PDF and tests. The database (migration 0065) decides holds; lab_failures there matches labFailures.
import type { DocSpec } from "./pdf/doc";

export type Limits = { max_moisture_pct: number | string | null; max_aflatoxin_ppb: number | string | null; min_protein_pct: number | string | null };
export type LabValues = {
  protein_pct?: number | string | null; moisture_pct?: number | string | null; aflatoxin_ppb?: number | string | null;
  fat_pct?: number | string | null; fibre_pct?: number | string | null; ash_pct?: number | string | null;
};
export type Certificate = {
  lot_no: string; batch_no: string | null; branch: string; product: string; bag_size_kg: number | string;
  produced_on: string; received_on: string;
  result: (LabValues & { tested_on: string; lab: string | null; source: "lot" | "batch" }) | null;
  limits: Limits; failures: string[] | null; hold: "on_hold" | "released" | "rejected" | null; pass: boolean | null;
};

export const COMPLAINT_KINDS = ["quality", "short_weight", "wrong_product", "damaged_bag", "other"] as const;
export type ComplaintKind = (typeof COMPLAINT_KINDS)[number];
export const KIND_LABEL: Record<ComplaintKind, string> = {
  quality: "Quality (smell, mould, animals refuse)", short_weight: "Short weight", wrong_product: "Wrong product",
  damaged_bag: "Damaged bag", other: "Other",
};
export const COMPLAINT_STATUS = ["open", "investigating", "closed"] as const;
export const HOLD_LABEL: Record<string, string> = { on_hold: "On hold", released: "Released", rejected: "Rejected" };

const num = (v: number | string | null | undefined) => (v === null || v === undefined || v === "" ? null : Number(v));

/** What is outside the limits, in plain words. Empty = pass. A missing value or limit is not judged. */
export function labFailures(v: LabValues, l: Limits): string[] {
  const out: string[] = [];
  const m = num(v.moisture_pct), a = num(v.aflatoxin_ppb), p = num(v.protein_pct);
  const mm = num(l.max_moisture_pct), ma = num(l.max_aflatoxin_ppb), mp = num(l.min_protein_pct);
  if (mm !== null && m !== null && m > mm) out.push(`moisture ${m}% is above the limit ${mm}%`);
  if (ma !== null && a !== null && a > ma) out.push(`aflatoxin ${a} ppb is above the limit ${ma} ppb`);
  if (mp !== null && p !== null && p < mp) out.push(`protein ${p}% is below the minimum ${mp}%`);
  return out;
}

/** A lab value typed on a phone: "12,5" or "12.5". Empty = null; anything else outside 0..max = NaN. */
export function parseLabValue(raw: FormDataEntryValue | null | undefined, max = 100): number | null {
  const s = String(raw ?? "").trim().replace(",", ".");
  if (!s) return null;
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(s)) return NaN;
  const n = Number(s);
  return n >= 0 && n <= max ? n : NaN;
}

/** The WhatsApp text to a customer who received a recalled lot. */
export function recallMessage(o: { customer: string; product: string; lotNo: string; bags: number; branch: string }) {
  return `Hello ${o.customer}, this is Henix Feeds ${o.branch}. ` +
    `Please stop using ${o.product}, lot ${o.lotNo} (${o.bags} bag${o.bags === 1 ? "" : "s"} delivered to you). ` +
    `We are checking its quality. Keep the bags aside; we will replace or collect them. Reply here with how many bags are left.`;
}

const show = (v: number | string | null | undefined, unit: string) => (num(v) === null ? "-" : `${Number(v)}${unit}`);

/** Rows of the certificate: value, limit and ok per line. */
export function certificateRows(c: Certificate): string[][] {
  const r: LabValues = c.result ?? {};
  const judge = (bad: boolean | null) => (bad === null ? "" : bad ? "OUT" : "OK");
  const cmp = (v: number | string | null | undefined, lim: number | string | null, dir: "max" | "min") => {
    const a = num(v), b = num(lim);
    if (a === null || b === null) return null;
    return dir === "max" ? a > b : a < b;
  };
  return [
    ["Crude protein", show(r.protein_pct, " %"), num(c.limits.min_protein_pct) === null ? "-" : `min ${Number(c.limits.min_protein_pct)} %`, judge(cmp(r.protein_pct, c.limits.min_protein_pct, "min"))],
    ["Moisture", show(r.moisture_pct, " %"), num(c.limits.max_moisture_pct) === null ? "-" : `max ${Number(c.limits.max_moisture_pct)} %`, judge(cmp(r.moisture_pct, c.limits.max_moisture_pct, "max"))],
    ["Aflatoxin (total)", show(r.aflatoxin_ppb, " ppb"), num(c.limits.max_aflatoxin_ppb) === null ? "-" : `max ${Number(c.limits.max_aflatoxin_ppb)} ppb`, judge(cmp(r.aflatoxin_ppb, c.limits.max_aflatoxin_ppb, "max"))],
    ["Crude fat", show(r.fat_pct, " %"), "-", ""],
    ["Crude fibre", show(r.fibre_pct, " %"), "-", ""],
    ["Ash", show(r.ash_pct, " %"), "-", ""],
  ];
}

export function verdict(c: Certificate) {
  if (c.pass === null) return "NO LAB RESULT YET";
  if (c.hold === "on_hold") return "ON HOLD";
  if (c.hold === "rejected") return "REJECTED";
  return c.pass ? "PASS" : "FAIL";
}

/** The certificate of analysis as a PDF spec (one A4 page). */
export function certificateSpec(c: Certificate, fmtDate: (d: string) => string, company = "Henix Feeds"): DocSpec {
  return {
    title: "Certificate of analysis", number: c.lot_no, branch: c.branch,
    meta: [
      ["Product", `${c.product}${c.bag_size_kg ? ` (${Number(c.bag_size_kg)} kg bag)` : ""}`],
      ["Lot", c.lot_no], ["Batch", c.batch_no ?? "-"],
      ["Production date", fmtDate(c.produced_on)],
      ["Tested", c.result ? `${fmtDate(c.result.tested_on)}${c.result.lab ? ` · ${c.result.lab}` : ""}${c.result.source === "batch" ? " · test of the production batch" : ""}` : "-"],
      ["Result", verdict(c)],
    ],
    columns: [{ label: "Parameter", width: 180 }, { label: "Value", width: 110, align: "right" }, { label: "Limit", width: 130, align: "right" }, { label: "", width: 95, align: "right" }],
    rows: certificateRows(c),
    totals: [["Result", verdict(c)]],
    footer: `${company} · values from the laboratory test recorded for this lot`,
  };
}
