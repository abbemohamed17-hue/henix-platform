import { todayLocal } from "@/lib/format";
import ExcelJS from "exceljs";
import { createHash } from "node:crypto";
import { toBags, toMinor } from "../money";

// The fixed loading-sheet template Nairobi fills in for every truck (docs/01-scope-and-phases.md).
export const TEMPLATE_COLUMNS = [
  "date_loaded", "truck_plate", "driver", "waybill_ref", "product",
  "bag_size_kg", "bags", "batch_no", "cost_per_bag", "currency",
] as const;

export type ImportProduct = { id: string; import_name: string; bag_size_kg: number | string; name: string };

export type RowStatus = "ok" | "unknown_product" | "bad_bags" | "bad_cost" | "duplicate";

export type ImportRow = {
  line: number; // row number in the sheet (header = 1)
  date_loaded: string | null;
  truck_plate: string;
  driver: string;
  waybill_ref: string;
  product: string;
  bag_size_kg: string;
  bags: number | null;
  bags_raw: string;
  batch_no: string;
  cost_raw: string;
  cost_minor: number | null;
  currency: string;
  product_id: string | null;
  status: RowStatus;
  skip: boolean;
};

export type ParseResult = { rows: ImportRow[]; headerError: string | null };

export function fileHash(buf: ArrayBuffer | Buffer): string {
  return createHash("sha256").update(Buffer.from(buf as ArrayBuffer)).digest("hex");
}

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("result" in v && v.result !== undefined) return cellText(v.result as ExcelJS.CellValue);
    if ("error" in v) return String(v.error); // formula error cell, e.g. #DIV/0!
    if ("text" in v) return String(v.text);
    if ("richText" in v) return v.richText.map((r) => r.text).join("");
  }
  return String(v).trim();
}

function toDate(s: string): string | null {
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s); // 05/12/2026 = day first
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}

export function matchProduct(products: ImportProduct[], name: string, size: string): ImportProduct | null {
  const n = norm(name);
  const kg = Number(String(size).replace(",", "."));
  return (
    products.find((p) => norm(p.import_name) === n && Number(p.bag_size_kg) === kg) ??
    null
  );
}

/** Status for every row, from scratch. Used after parsing and after a person fixes a row. */
/** Most rows a loading sheet may have: a truck carries a few dozen lines, never thousands. */
export const MAX_ROWS = 500;
const MAX_CELL = 200;

export function validateRows(rows: ImportRow[], products: ImportProduct[], branchCurrency?: string): ImportRow[] {
  const seen = new Set<string>();
  return rows.map((r) => {
    const row = { ...r };
    if (!row.product_id || !products.some((p) => p.id === row.product_id)) {
      row.product_id = matchProduct(products, row.product, row.bag_size_kg)?.id ?? null;
    }
    row.bags = toBags(row.bags_raw);
    row.cost_minor = row.cost_raw === "" ? 0 : toMinor(row.cost_raw);
    if (!row.product_id) row.status = "unknown_product";
    else if (row.bags === null || row.bags <= 0) row.status = "bad_bags";
    else if (row.cost_minor === null) row.status = "bad_cost";
    // a cost in another currency than the branch keeps (USD in Mogadishu) would be stored wrong
    else if (branchCurrency && row.currency !== branchCurrency) row.status = "bad_cost";
    else {
      const key = `${row.product_id}|${norm(row.batch_no)}|${row.bags}`;
      row.status = !row.skip && seen.has(key) ? "duplicate" : "ok";
      if (!row.skip) seen.add(key);
    }
    return row;
  });
}

export function blockingRows(rows: ImportRow[]): ImportRow[] {
  return rows.filter((r) => !r.skip && r.status !== "ok");
}

export async function parseLoadingSheet(
  buf: ArrayBuffer | Buffer, products: ImportProduct[], branchCurrency = "USD",
): Promise<ParseResult> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as ArrayBuffer);
  } catch {
    return { rows: [], headerError: "not_xlsx" };
  }
  const ws = wb.worksheets[0];
  if (!ws) return { rows: [], headerError: "empty" };

  const header = (ws.getRow(1).values as ExcelJS.CellValue[]).slice(1).map((v) => norm(cellText(v)));
  const idx: Record<string, number> = {};
  for (const col of TEMPLATE_COLUMNS) {
    const i = header.indexOf(col);
    if (i === -1) return { rows: [], headerError: `missing_column:${col}` };
    idx[col] = i + 1;
  }

  const rows: ImportRow[] = [];
  let tooMany = false;
  ws.eachRow({ includeEmpty: false }, (row, n) => {
    if (n === 1) return;
    if (rows.length >= MAX_ROWS) { tooMany = true; return; }
    const get = (c: string) => cellText(row.getCell(idx[c]).value).slice(0, MAX_CELL);
    if (TEMPLATE_COLUMNS.every((c) => get(c) === "")) return;
    // a pre-filled product line where nobody typed bags or cost (opening stock sheet): not part of the load
    if (get("bags") === "" && get("cost_per_bag") === "") return;
    rows.push({
      line: n,
      date_loaded: toDate(get("date_loaded")),
      truck_plate: get("truck_plate"),
      driver: get("driver"),
      waybill_ref: get("waybill_ref"),
      product: get("product"),
      bag_size_kg: get("bag_size_kg"),
      bags: null,
      bags_raw: get("bags"),
      batch_no: get("batch_no"),
      cost_raw: get("cost_per_bag"),
      cost_minor: null,
      currency: (get("currency") || branchCurrency).toUpperCase(),
      product_id: null,
      status: "ok",
      skip: false,
    });
  });
  if (tooMany) return { rows: [], headerError: "too_many_rows" };
  return { rows: validateRows(rows, products, branchCurrency), headerError: null };
}

/** The empty template to send to Nairobi, with one example row and a product list sheet. */
export async function buildTemplate(products: { import_name: string; bag_size_kg: number | string }[], sample = false,
  opening?: { currency: string }): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Henix Platform";
  const ws = wb.addWorksheet("Loading sheet");
  ws.columns = TEMPLATE_COLUMNS.map((c) => ({ header: c, key: c, width: c === "product" ? 26 : 15 }));
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  if (sample) {
    // a filled-in truck for demos: upload it on the import screen
    const today = todayLocal();
    products.slice(0, 6).forEach((p, i) => ws.addRow({
      date_loaded: today, truck_plate: "KDC 882L", driver: "Samuel Mutua", waybill_ref: "WB-DEMO-31",
      product: p.import_name, bag_size_kg: Number(p.bag_size_kg), bags: [200, 150, 200, 100, 300, 150][i],
      batch_no: `B-DEMO-${i + 1}`, cost_per_bag: [19, 18.5, 18, 17.5, 16.5, 15][i], currency: "USD",
    }));
  }
  if (opening) {
    // opening stock: one line per product; fill in bags and cost for what is in the store today
    const today = todayLocal();
    for (const p of products) ws.addRow({
      date_loaded: today, truck_plate: "OPENING STOCK", driver: "", waybill_ref: "START",
      product: p.import_name, bag_size_kg: Number(p.bag_size_kg), bags: "", batch_no: "", cost_per_bag: "", currency: opening.currency,
    });
  }
  const list = wb.addWorksheet("Products");
  list.columns = [{ header: "product", key: "p", width: 30 }, { header: "bag_size_kg", key: "k", width: 12 }];
  list.getRow(1).font = { bold: true };
  for (const p of products) list.addRow({ p: p.import_name, k: Number(p.bag_size_kg) });
  const help = wb.addWorksheet("How to fill in");
  [
    "One row per product on the truck.",
    "date_loaded: YYYY-MM-DD. truck_plate, driver, waybill_ref: the same on every row.",
    "product and bag_size_kg: exactly as on the Products sheet.",
    "bags: whole number. cost_per_bag: e.g. 18.50. currency: USD or KES.",
    "batch_no: the batch printed on the bags, if any.",
    "Rows where both bags and cost_per_bag are empty are left out (products you do not have).",
  ].forEach((l) => help.addRow([l]));
  help.getColumn(1).width = 90;
  return Buffer.from(await wb.xlsx.writeBuffer());
}
