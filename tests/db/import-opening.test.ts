import { describe, expect, it } from "vitest";
import { buildTemplate, parseLoadingSheet } from "../../lib/import/loading-sheet";

const products = [
  { id: "p-dairy", import_name: "Dairy Meal", bag_size_kg: 70, name: "Dairy Meal 70kg" },
  { id: "p-layers", import_name: "Layers Mash", bag_size_kg: 50, name: "Layers Mash 50kg" },
];

describe("opening stock sheet", () => {
  it("lists every product; untouched lines are left out, a line with bags counts (cost is optional)", async () => {
    const buf = await buildTemplate(products, false, { currency: "USD" });
    const empty = await parseLoadingSheet(buf, products);
    expect(empty.headerError).toBeNull();
    expect(empty.rows).toHaveLength(0);

    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    ws.getRow(2).getCell(7).value = 120; ws.getRow(2).getCell(9).value = 18.5;  // Dairy Meal: 120 bags at 18.50
    ws.getRow(3).getCell(7).value = 30;                                         // Layers: bags, cost left empty
    const filled = await parseLoadingSheet(Buffer.from(await wb.xlsx.writeBuffer()), products);
    expect(filled.rows.map((r) => [r.product_id, r.bags, r.status])).toEqual([["p-dairy", 120, "ok"], ["p-layers", 30, "ok"]]);
  });
});
