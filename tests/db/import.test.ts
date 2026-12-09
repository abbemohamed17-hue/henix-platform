import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { blockingRows, buildTemplate, fileHash, parseLoadingSheet, TEMPLATE_COLUMNS, validateRows } from "../../lib/import/loading-sheet";
import { toMinor } from "../../lib/money";
import { as, errorOf, inTx, one } from "./helpers";
import { makeWorld } from "./world";

async function sheet(rows: (string | number)[][], header: readonly string[] = TEMPLATE_COLUMNS) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("s");
  ws.addRow([...header]);
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const products = [
  { id: "p-dairy", import_name: "Dairy Meal", bag_size_kg: 70, name: "Dairy Meal 70kg" },
  { id: "p-layers", import_name: "Layers Mash", bag_size_kg: "50.00", name: "Layers Mash 50kg" },
];
const row = (product: string, size: number, bags: string | number, cost: string | number = "18.50", batch = "B1") =>
  ["2026-12-01", "KCX 123A", "Ali", "WB-77", product, size, bags, batch, cost, "USD"];

describe("Excel import (phase 1)", () => {
  it("marks each row ok or wrong", async () => {
    const buf = await sheet([
      row("Dairy Meal", 70, 40),
      row("dairy meal ", 70, 12, 18, "B2"), // case and spaces do not matter
      row("Broiler Finisher", 50, 10),      // unknown product
      row("Layers Mash", 70, 10),           // right name, wrong bag size
      row("Layers Mash", 50, "ten"),        // bags not a number
      row("Layers Mash", 50, 7.5),          // half bags
      row("Layers Mash", 50, 10, "abc"),    // bad cost
      row("Dairy Meal", 70, 40),            // same as row 1
    ]);
    const { rows, headerError } = await parseLoadingSheet(buf, products);
    expect(headerError).toBeNull();
    expect(rows.map((r) => r.status)).toEqual([
      "ok", "ok", "unknown_product", "unknown_product", "bad_bags", "bad_bags", "bad_cost", "duplicate",
    ]);
    expect(rows[0]).toMatchObject({ product_id: "p-dairy", bags: 40, cost_minor: 1850, date_loaded: "2026-12-01", truck_plate: "KCX 123A" });
    expect(blockingRows(rows)).toHaveLength(6);
  });

  it("a fixed or skipped row stops blocking", async () => {
    const { rows } = await parseLoadingSheet(await sheet([row("Dairy Meal", 70, 5), row("Daity Meal", 70, 5, "1", "B9")]), products);
    expect(blockingRows(rows)).toHaveLength(1);
    const fixed = validateRows(rows.map((r) => (r.line === 3 ? { ...r, product_id: "p-dairy" } : r)), products);
    expect(blockingRows(fixed)).toHaveLength(0);
    const skipped = validateRows(rows.map((r) => (r.line === 3 ? { ...r, skip: true } : r)), products);
    expect(blockingRows(skipped)).toHaveLength(0);
  });

  it("refuses a sheet without the template columns", async () => {
    const { headerError } = await parseLoadingSheet(await sheet([["x"]], ["product", "bags"]), products);
    expect(headerError).toBe("missing_column:date_loaded");
    expect((await parseLoadingSheet(Buffer.from("not excel"), products)).headerError).toBe("not_xlsx");
  });

  it("the template reads back with no rows and the right header", async () => {
    const t = await buildTemplate(products);
    const { rows, headerError } = await parseLoadingSheet(t, products);
    expect(headerError).toBeNull();
    expect(rows).toHaveLength(0);
  });

  it("money is parsed to integer cents without floats", () => {
    expect(toMinor("18.5")).toBe(1850);
    expect(toMinor("1,200.05")).toBe(120005);
    expect(toMinor(0.1 + 0.2)).toBe(30);
    expect(toMinor("1.234")).toBeNull();
    expect(toMinor("-5")).toBeNull();
  });

  it("a sheet with an unknown product cannot become a receipt; a valid one makes a draft, not stock", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.store.id);
      const bad = [
        { line: 2, product_id: w.dairy, bags: 10, cost_minor: 1500, truck_plate: "KCX", status: "ok" },
        { line: 3, product_id: null, product: "Mystery Feed", bags: 5, cost_minor: 1500, status: "unknown_product" },
      ];
      const b1 = (await one<{ id: string }>(c,
        "insert into import_batches (branch_id, file_name, file_hash, rows) values ($1, 'a.xlsx', 'h1', $2::jsonb) returning id",
        [w.mog, JSON.stringify(bad)])).id;
      expect(await errorOf(c, "select create_receipt_from_import($1)", [b1])).toMatch(/still have errors/);
      // a client that lies about the status is still caught in the database
      const lying = bad.map((r) => ({ ...r, status: "ok" }));
      await c.query("update import_batches set rows = $2::jsonb where id = $1", [b1, JSON.stringify(lying)]);
      expect(await errorOf(c, "select create_receipt_from_import($1)", [b1])).toMatch(/still have errors/);

      // skip the bad row -> draft receipt, stock unchanged until posted
      await c.query("update import_batches set rows = $2::jsonb where id = $1",
        [b1, JSON.stringify([bad[0], { ...bad[1], skip: true }])]);
      const rec = (await one<{ id: string }>(c, "select create_receipt_from_import($1) id", [b1])).id;
      expect((await one<{ id: string }>(c, "select create_receipt_from_import($1) id", [b1])).id).toBe(rec); // idempotent
      const r = await one<{ status: string; truck_plate: string }>(c, "select * from receipts where id = $1", [rec]);
      expect(r).toMatchObject({ status: "draft", truck_plate: "KCX" });
      expect(Number((await one<{ n: string }>(c, "select count(*) n from stock_moves")).n)).toBe(0);
      await c.query("update receipt_lines set bags_received = 9 where receipt_id = $1", [rec]); // counted 9, not 10
      await c.query("select post_receipt($1)", [rec]);
      expect((await one<{ bags: number }>(c, "select bags from stock_by_product where product_id = $1 and branch_id = $2", [w.dairy, w.mog])).bags).toBe(9);
    }));

  it("the same file twice warns", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      const buf = await sheet([row("Dairy Meal", 70, 5)]);
      const hash = fileHash(buf);
      expect(hash).toBe(fileHash(Buffer.from(buf)));
      await as(c, w.store.id);
      expect((await one<{ d: string | null }>(c, "select import_duplicate_of($1, $2) d", [w.mog, hash])).d).toBeNull();
      const id = (await one<{ id: string }>(c,
        "insert into import_batches (branch_id, file_name, file_hash) values ($1, 'a.xlsx', $2) returning id", [w.mog, hash])).id;
      expect((await one<{ d: string | null }>(c, "select import_duplicate_of($1, $2) d", [w.mog, hash])).d).toBe(id);
      // a clerk in another branch does not learn about it
      await as(c, w.thrClerk.id);
      expect((await one<{ d: string | null }>(c, "select import_duplicate_of($1, $2) d", [w.mog, hash])).d).toBeNull();
    }));
});

describe("loading sheet limits (quality pass)", () => {
  it("a cost in another currency than the branch blocks the row; a huge sheet is refused", async () => {
    const products = [{ id: "p-dairy", name: "Dairy Meal 70kg", import_name: "Dairy Meal", bag_size_kg: 70 }];
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Load");
    ws.addRow([...TEMPLATE_COLUMNS]);
    const base = Object.fromEntries(TEMPLATE_COLUMNS.map((c) => [c, ""])) as Record<string, string | number>;
    const r1: Record<string, string | number> = { ...base, product: "Dairy Meal", bag_size_kg: 70, bags: 5, cost_per_bag: "1500", currency: "KES" };
    ws.addRow(TEMPLATE_COLUMNS.map((c) => r1[c]));
    const { rows } = await parseLoadingSheet(Buffer.from(await wb.xlsx.writeBuffer()), products, "USD");
    expect(rows[0].status).toBe("bad_cost");
    const r2: Record<string, string | number> = { ...base, product: "Dairy Meal", bag_size_kg: 70, bags: 1, currency: "USD" };
    for (let i = 0; i < 600; i++) ws.addRow(TEMPLATE_COLUMNS.map((c) => r2[c]));
    const big = await parseLoadingSheet(Buffer.from(await wb.xlsx.writeBuffer()), products, "USD");
    expect(big.headerError).toBe("too_many_rows");
  });
});

describe("import of a sheet that is already a receipt (rule 5)", () => {
  it("is refused, whatever the case of the waybill; a different waybill still works", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.store.id);
      const rec = await one<{ id: string; number: string }>(c,
        "insert into receipts (branch_id, waybill_ref, source) values ($1,'LS-NGO-2026-0001','transfer') returning id, number", [w.mog]);
      const mk = async (waybill: string) => (await one<{ id: string }>(c,
        "insert into import_batches (branch_id, file_name, file_hash, rows) values ($1,'x.xlsx',$2,$3) returning id",
        [w.mog, waybill + Math.random(), JSON.stringify([{ line: 2, product_id: w.dairy, bags: 10, cost_minor: 1500, waybill_ref: waybill, status: "ok" }])])).id;
      const dup = await mk(" ls-ngo-2026-0001 ");
      const err = await errorOf(c, "select create_receipt_from_import($1)", [dup]);
      expect(err).toMatch(/already receipt/);
      expect(err).toContain(rec.number);
      expect((await one<{ n: string }>(c, "select count(*) n from receipts where branch_id=$1", [w.mog])).n).toBe("1");
      const fresh = await mk("LS-NGO-2026-0002");
      expect((await one<{ id: string }>(c, "select create_receipt_from_import($1) id", [fresh])).id).toBeTruthy();
    }));

  it("a formula error cell reads as its error text, not [object Object]", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("s");
    ws.addRow([...TEMPLATE_COLUMNS]);
    ws.addRow(["2026-12-01", "KCX", "Ali", "WB-1", "Dairy Meal", 70, 5, "B1", 18, "USD"]);
    ws.getCell("G2").value = { error: "#DIV/0!" } as ExcelJS.CellErrorValue;
    const { rows } = await parseLoadingSheet(Buffer.from(await wb.xlsx.writeBuffer()),
      [{ id: "p-dairy", import_name: "Dairy Meal", bag_size_kg: 70, name: "Dairy Meal 70kg" }]);
    expect(rows[0].bags_raw).toBe("#DIV/0!");
    expect(rows[0].status).toBe("bad_bags");
  });
});
