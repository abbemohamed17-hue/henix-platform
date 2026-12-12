// Bag labels: formats, copies and the public verify link. Pure logic, no server imports.

export type LabelFormat = "100x150" | "50x30" | "a4";

export const LABEL_FORMATS: Record<LabelFormat, { name: string; page: string; w: number; h: number }> = {
  "100x150": { name: "Bag label 100 × 150 mm", page: "100mm 150mm", w: 100, h: 150 },
  "50x30": { name: "Small sticker 50 × 30 mm", page: "50mm 30mm", w: 50, h: 30 },
  a4: { name: "A4 sheet, 8 labels (105 × 74 mm)", page: "A4", w: 105, h: 74 },
};

export const MAX_COPIES = 200;
/** Never put more than this many labels on one page, whatever the copies say. */
export const MAX_LABELS = 1000;

export function parseFormat(v: string | null | undefined): LabelFormat {
  return v === "50x30" || v === "a4" || v === "100x150" ? v : "100x150";
}

/** Copies per lot: a whole number from 1 to MAX_COPIES; anything else is 1. */
export function parseCopies(v: string | null | undefined): number {
  const s = String(v ?? "").trim();
  if (!/^\d{1,6}$/.test(s)) return 1;
  const n = Number(s);
  return n < 1 ? 1 : Math.min(n, MAX_COPIES);
}

/** Best-before date (YYYY-MM-DD) from the production date and the shelf life in days. */
export function bestBefore(producedOn: string, shelfLifeDays: number | null | undefined): string {
  const days = Number.isInteger(shelfLifeDays) && (shelfLifeDays as number) > 0 ? (shelfLifeDays as number) : 90;
  const d = new Date(`${producedOn.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return "";
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The link printed in the QR code. */
export function verifyUrl(base: string, token: string): string {
  return `${base.replace(/\/+$/, "")}/v/${encodeURIComponent(token)}`;
}

/** Each lot repeated `copies` times, in order, cut at MAX_LABELS. */
export function expandLabels<T>(lots: T[], copies: number): T[] {
  const out: T[] = [];
  for (const l of lots) {
    for (let i = 0; i < copies; i++) {
      if (out.length >= MAX_LABELS) return out;
      out.push(l);
    }
  }
  return out;
}

/** The CSS for one format: page size for the printer, label size on screen and paper. */
export function labelCss(f: LabelFormat): string {
  const { page, w, h } = LABEL_FORMATS[f];
  const sheet = f === "a4";
  return `
@page { size: ${page}; margin: 0; }
.blabels { display: flex; flex-wrap: wrap; gap: ${sheet ? 0 : 8}px; ${sheet ? "width: 210mm;" : ""} }
.blabel { width: ${w}mm; height: ${h}mm; box-sizing: border-box; overflow: hidden; background: #fff; color: #111;
  border: 1px dashed #9aa59a; padding: ${f === "50x30" ? "1.5mm" : "4mm"}; display: flex; flex-direction: column;
  break-inside: avoid; page-break-inside: avoid; font-family: inherit; }
.blabel svg { display: block; width: 100%; height: 100%; }
@media print {
  .blabels { gap: 0; }
  .blabel { border: ${sheet ? "1px dashed #ccc" : "0"}; ${sheet ? "" : "break-after: page; page-break-after: always;"} }
  ${sheet ? ".blabel:nth-child(8n) { break-after: page; page-break-after: always; }" : ""}
}`;
}
