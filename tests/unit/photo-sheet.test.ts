import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { sheetToRows, unsureLines, type SheetRead } from "@/lib/import/photo-sheet";
import { blockingRows } from "@/lib/import/loading-sheet";

const products = [
  { id: "p1", import_name: "BROILER STARTER CRUMBS", bag_size_kg: 50, name: "Broiler Starter Crumbs" },
  { id: "p2", import_name: "LAYERS MASH", bag_size_kg: "50", name: "Layers Mash" },
];
const line = (o: Partial<SheetRead["lines"][number]>) => ({
  product_as_written: "", product_code: "", bag_size_kg: "", bags: "", batch_no: "", cost_per_bag: "", unsure: false, ...o,
});
const sheet = (lines: SheetRead["lines"], extra: Partial<SheetRead> = {}): SheetRead => ({
  readable: true, date_loaded: "2026-12-11", truck_plate: "KDA 123A", driver: "Ali", waybill_ref: "WB-9", currency: "", lines, ...extra,
});

describe("photo loading sheet -> import rows", () => {
  it("matches by the product code Claude picked and fills the header on every row", () => {
    const rows = sheetToRows(sheet([line({ product_as_written: "Broiler strt", product_code: "BROILER STARTER CRUMBS", bags: "120", batch_no: "B7" })]), products, "USD");
    expect(rows[0]).toMatchObject({ product_id: "p1", bags: 120, status: "ok", truck_plate: "KDA 123A", waybill_ref: "WB-9", date_loaded: "2026-12-11", currency: "USD", cost_minor: 0 });
  });

  it("a code that is not in the list never becomes a product: the row is blocked", () => {
    const rows = sheetToRows(sheet([line({ product_as_written: "Camel cubes", product_code: "CAMEL", bags: "10" })]), products, "USD");
    expect(rows[0].status).toBe("unknown_product");
    expect(blockingRows(rows)).toHaveLength(1);
  });

  it("unreadable or bad numbers block posting, like the Excel import", () => {
    const rows = sheetToRows(sheet([
      line({ product_code: "LAYERS MASH", bags: "" }),
      line({ product_code: "LAYERS MASH", bags: "12.5" }),
      line({ product_code: "LAYERS MASH", bags: "5", cost_per_bag: "abc" }),
    ]), products, "USD");
    expect(rows.map((r) => r.status)).toEqual(["bad_bags", "bad_bags", "bad_cost"]);
  });

  it("a cost in another currency than the branch keeps is blocked", () => {
    const rows = sheetToRows(sheet([line({ product_code: "LAYERS MASH", bags: "5", cost_per_bag: "2500" })], { currency: "KES" }), products, "USD");
    expect(rows[0].status).toBe("bad_cost");
  });

  it("a bad date is dropped, and unsure lines are reported 1-based", () => {
    const read = sheet([line({ product_code: "LAYERS MASH", bags: "5" }), line({ product_code: "LAYERS MASH", bags: "6", unsure: true })], { date_loaded: "11/12" });
    expect(sheetToRows(read, products, "USD")[0].date_loaded).toBeNull();
    expect(unsureLines(read)).toEqual([2]);
  });
});
