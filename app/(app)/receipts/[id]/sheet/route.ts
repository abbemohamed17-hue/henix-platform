import ExcelJS from "exceljs";
import { getMe } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

/** The receipt as an Excel sheet: what was sent (e.g. from Nairobi), with a column to write the count. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getMe())) return new Response("Unauthorized", { status: 401 });
  const { id } = await params;
  const sb = await supabaseServer();
  const { data: r } = await sb.from("receipts").select("*").eq("id", id).maybeSingle();
  if (!r) return new Response("Not found", { status: 404 });
  const { data: lines } = await sb.from("receipt_lines").select("bags_expected, bags_received, batch_no, cost_per_bag_minor, currency, products(name, import_name, bag_size_kg)")
    .eq("receipt_id", id).order("created_at");
  const wb = new ExcelJS.Workbook();
  wb.creator = "Henix Platform";
  const ws = wb.addWorksheet("Truck");
  ws.addRow([`Henix Feeds ${r.number ?? ""}`, `Truck ${r.truck_plate ?? ""}`, `Driver ${r.driver_name ?? ""}`, `Waybill ${r.waybill_ref ?? ""}`, `From ${r.from_location ?? ""}`]).font = { bold: true };
  ws.addRow([]);
  const head = ws.addRow(["product", "bag_size_kg", "batch_no", "bags_sent", "bags_counted", "difference", "cost_per_bag", "currency"]);
  head.font = { bold: true };
  ws.columns.forEach((c, i) => { c.width = [28, 12, 16, 12, 14, 12, 14, 10][i]; });
  (lines ?? []).forEach((l, i) => {
    const p = l.products as unknown as { name: string; bag_size_kg: number } | null;
    const row = 4 + i;
    ws.addRow([p?.name, Number(p?.bag_size_kg ?? 0), l.batch_no ?? "", l.bags_expected, l.bags_received ?? null,
      { formula: `IF(E${row}="","",E${row}-D${row})` }, Number(l.cost_per_bag_minor) / 100, l.currency]);
  });
  const end = 3 + (lines?.length ?? 0);
  ws.addRow(["Total", "", "", { formula: `SUM(D4:D${end})` }, { formula: `SUM(E4:E${end})` }]).font = { bold: true };
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  return new Response(new Uint8Array(buf), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="henix-${(r.number ?? "receipt").toLowerCase()}.xlsx"`,
    },
  });
}
