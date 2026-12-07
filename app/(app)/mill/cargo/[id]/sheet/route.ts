import ExcelJS from "exceljs";
import { TEMPLATE_COLUMNS } from "@/lib/import/loading-sheet";
import { getMe } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

// The loading sheet of one truck, in the same template Mogadishu imports.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await getMe();
  if (!me || !["owner", "storekeeper"].includes(me.role)) return new Response("Not allowed", { status: 403 });
  const { id } = await params;
  const sb = await supabaseServer();
  const { data: s } = await sb.from("shipments").select("*").eq("id", id).maybeSingle();
  if (!s) return new Response("Not found", { status: 404 });
  const [{ data: lines }, { data: products }, { data: lots }] = await Promise.all([
    sb.from("shipment_lines").select("*").eq("shipment_id", id),
    sb.from("products").select("id, import_name, bag_size_kg"),
    sb.from("finished_lots").select("id, lot_no").eq("branch_id", s.branch_id),
  ]);
  const pn = new Map((products ?? []).map((p) => [p.id, p]));
  const ln = new Map((lots ?? []).map((l) => [l.id, l.lot_no]));
  const wb = new ExcelJS.Workbook();
  wb.creator = "Henix Platform";
  const ws = wb.addWorksheet("Loading sheet");
  ws.columns = TEMPLATE_COLUMNS.map((c) => ({ header: c, key: c, width: c === "product" ? 26 : 16 }));
  ws.getRow(1).font = { bold: true };
  for (const l of lines ?? []) {
    const p = pn.get(l.product_id);
    ws.addRow({
      date_loaded: s.date_loaded, truck_plate: s.truck_plate, driver: s.driver_name ?? "", waybill_ref: s.waybill_ref ?? s.number,
      product: p?.import_name, bag_size_kg: Number(p?.bag_size_kg), bags: l.bags, batch_no: ln.get(l.lot_id),
      cost_per_bag: Number(l.cost_per_bag_minor) / 100, currency: l.currency,
    });
  }
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  return new Response(new Uint8Array(buf), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${s.number}.xlsx"`,
    },
  });
}
