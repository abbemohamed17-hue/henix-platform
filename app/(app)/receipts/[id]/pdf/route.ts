import { fmtDate } from "@/lib/format";
import { formatMinor } from "@/lib/money";
import { pdfResponse, renderDoc } from "@/lib/pdf/doc";
import { getMe } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await getMe();
  if (!me) return new Response("Unauthorized", { status: 401 });
  const { id } = await params;
  const sb = await supabaseServer();
  const { data: r } = await sb.from("receipts").select("*, branches!receipts_branch_id_fkey(name)").eq("id", id).maybeSingle();
  if (!r) return new Response("Not found", { status: 404 });
  const { data: lines } = await sb.from("receipt_lines").select("*, products(name), finished_lots!receipt_lines_finished_lot_id_fkey(lot_no)").eq("receipt_id", id).order("created_at");
  const bytes = await renderDoc({
    brand: me.company, title: "Receipt note", number: r.number, branch: r.branches?.name ?? "",
    meta: [["Received on", fmtDate(r.received_on)], ["From", r.from_location ?? ""], ["Truck", r.truck_plate ?? ""],
      ["Driver", r.driver_name ?? ""], ["Waybill", r.waybill_ref ?? ""], ["Status", r.status]],
    columns: [{ label: "Product", width: 170 }, { label: "Lot", width: 95 }, { label: "Expected", width: 60, align: "right" },
      { label: "Counted", width: 60, align: "right" }, { label: "Cost/bag", width: 70, align: "right" }, { label: "Batch", width: 60 }],
    rows: (lines ?? []).map((l) => [l.products?.name ?? "", l.finished_lots?.lot_no ?? "", String(l.bags_expected),
      String(l.bags_received ?? ""), formatMinor(l.cost_per_bag_minor, l.currency), l.batch_no ?? ""]),
    totals: [["Bags counted", String((lines ?? []).reduce((a, l) => a + (l.bags_received ?? 0), 0))]],
    footer: `${me.company.name} · internal document`,
  });
  return pdfResponse(bytes, r.number);
}
