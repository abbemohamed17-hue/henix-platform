import "server-only";
import { fitText } from "./fit";
import { HENIX_BRAND, hexToRgb01, type Brand } from "../company";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

// One simple A4 layout for every document: invoice, delivery note, till receipt, receipt note.
export type DocSpec = {
  title: string;
  number: string;
  branch: string;
  meta: [string, string][];
  columns: { label: string; width: number; align?: "right" }[];
  rows: string[][];
  totals?: [string, string][];
  footer?: string;
  brand?: Brand; // the company on the header band; Henix when not given
  /** A QR code (PNG) with a few lines of text next to it, printed above the footer (KRA eTIMS). */
  qr?: { png: Uint8Array; lines: string[] };
};

const GREEN = rgb(0x1f / 255, 0x51 / 255, 0x32 / 255);
const MUTED = rgb(0x5b / 255, 0x63 / 255, 0x59 / 255);

// Helvetica (WinAnsi) cannot draw every character; keep Latin text, replace the rest.
const safe = (s: string) => s.replace(/[^\x20-\x7E -ÿ]/g, "?");

const logoCache = new Map<string, Uint8Array | null>();

/** The company's logo from its website, fetched once per server instance and address. Null if unreachable. */
async function loadLogo(pdf: PDFDocument, url: string | null) {
  if (!url) return null;
  if (!logoCache.has(url)) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(4000) });
      logoCache.set(url, r.ok ? new Uint8Array(await r.arrayBuffer()) : null);
    } catch {
      logoCache.set(url, null);
    }
    if (logoCache.size > 50) logoCache.delete(logoCache.keys().next().value!);
  }
  const bytes = logoCache.get(url);
  if (!bytes) return null;
  try { return await pdf.embedPng(bytes); } catch { try { return await pdf.embedJpg(bytes); } catch { return null; } }
}

export async function renderDoc(spec: DocSpec): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page = pdf.addPage([595, 842]);
  const M = 40;
  let y = 842 - M;

  const text = (p: PDFPage, s: string, x: number, yy: number, f: PDFFont, size = 10, color = rgb(0.1, 0.12, 0.1)) =>
    p.drawText(safe(s), { x, y: yy, size, font: f, color });

  // header band
  const brand = spec.brand ?? HENIX_BRAND;
  const band = brand.primary_color.toUpperCase() === HENIX_BRAND.primary_color ? GREEN : rgb(...hexToRgb01(brand.primary_color));
  page.drawRectangle({ x: 0, y: 842 - 70, width: 595, height: 70, color: band });
  const logo = await loadLogo(pdf, brand.logo_url);
  let nameX = M + 52;
  if (logo) {
    const h = 40, w = Math.min(130, (logo.width / logo.height) * h);
    page.drawRectangle({ x: M, y: 842 - 58, width: w + 16, height: h + 6, color: rgb(1, 1, 1) });
    page.drawImage(logo, { x: M + 8, y: 842 - 55, width: w, height: h });
    nameX = M + w + 30;
  } else {
    page.drawRectangle({ x: M, y: 842 - 55, width: 40, height: 40, color: rgb(0xf2 / 255, 0xc1 / 255, 0x4e / 255) });
    text(page, brand.short_name.slice(0, 1).toUpperCase(), M + 13, 842 - 45, bold, 20, band);
  }
  text(page, brand.name.toUpperCase(), nameX, 842 - 33, bold, 16, rgb(1, 1, 1));
  text(page, spec.branch, nameX, 842 - 50, font, 10, rgb(1, 1, 1));
  y = 842 - 100;
  text(page, spec.title, M, y, bold, 18);
  text(page, spec.number, 595 - M - bold.widthOfTextAtSize(safe(spec.number), 12), y, bold, 12);
  y -= 24;
  for (const [k, v] of spec.meta) {
    text(page, k, M, y, font, 10, MUTED);
    text(page, v, M + 120, y, font, 10);
    y -= 15;
  }
  y -= 10;

  const drawHead = () => {
    let x = M;
    page.drawLine({ start: { x: M, y: y + 12 }, end: { x: 595 - M, y: y + 12 }, thickness: 0.5, color: MUTED });
    for (const c of spec.columns) {
      const w = bold.widthOfTextAtSize(safe(c.label), 9);
      text(page, c.label, c.align === "right" ? x + c.width - w : x, y, bold, 9, MUTED);
      x += c.width;
    }
    y -= 16;
  };
  drawHead();
  for (const r of spec.rows) {
    if (y < 120) { page = pdf.addPage([595, 842]); y = 842 - M; drawHead(); }
    let x = M;
    r.forEach((cell, i) => {
      const c = spec.columns[i];
      const w = font.widthOfTextAtSize(safe(cell), 10);
      text(page, cell, c.align === "right" ? x + c.width - w : x, y, font, 10);
      x += c.width;
    });
    y -= 16;
  }
  page.drawLine({ start: { x: M, y: y + 10 }, end: { x: 595 - M, y: y + 10 }, thickness: 0.5, color: MUTED });
  y -= 8;
  for (const [k, v] of spec.totals ?? []) {
    // keep clear of the footer: continue the totals on a new page
    if (y < 80) { page = pdf.addPage([595, 842]); y = 842 - M; }
    const w = bold.widthOfTextAtSize(safe(v), 11);
    const right = 595 - M - w - 12; // label must end before the amount starts
    const label = fitText(safe(k), (s) => font.widthOfTextAtSize(s, 11), right - M);
    const lw = font.widthOfTextAtSize(label, 11);
    text(page, label, Math.max(M, Math.min(595 - M - 200, right - lw)), y, font, 11, MUTED);
    text(page, v, 595 - M - w, y, bold, 11);
    y -= 18;
  }
  if (spec.qr) {
    if (y < 170) { page = pdf.addPage([595, 842]); y = 842 - M; }
    const img = await pdf.embedPng(spec.qr.png);
    const size = 90, top = y - 4;
    page.drawImage(img, { x: M, y: top - size, width: size, height: size });
    spec.qr.lines.forEach((l, i) => text(page, l, M + size + 12, top - 14 - i * 13, i === 0 ? bold : font, 9));
  }
  if (spec.footer) text(page, spec.footer, M, 50, font, 9, MUTED);
  return pdf.save();
}

export function pdfResponse(bytes: Uint8Array, filename: string, download = false) {
  return new Response(Buffer.from(bytes), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `${download ? "attachment" : "inline"}; filename="${filename}.pdf"`,
      "cache-control": "private, no-store",
    },
  });
}
