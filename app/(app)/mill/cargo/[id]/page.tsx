import { notFound } from "next/navigation";
import { Flash, Money, Shell } from "@/components/Shell";
import { WaSend } from "@/components/WaSend";
import type { SP } from "@/lib/flash";
import { fmtDate } from "@/lib/format";
import { millCtx } from "@/lib/mill";
import { supabaseServer } from "@/lib/supabase/server";

export default async function ShipmentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const c = await millCtx(["owner", "storekeeper"], "mill");
  const { id } = await params;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const { data: s } = await sb.from("shipments").select("*").eq("id", id).maybeSingle();
  if (!s) notFound();
  const [{ data: lines }, { data: products }, { data: to }, { data: lots }, { data: rec }] = await Promise.all([
    sb.from("shipment_lines").select("*").eq("shipment_id", id),
    sb.from("products").select("id, name, bag_size_kg"),
    sb.from("branches").select("name").eq("id", s.to_branch_id).maybeSingle(),
    sb.from("finished_lots").select("id, lot_no").eq("branch_id", s.branch_id),
    s.receipt_id ? sb.from("receipts").select("status, number").eq("id", s.receipt_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const pn = new Map((products ?? []).map((p) => [p.id, p]));
  const ln = new Map((lots ?? []).map((l) => [l.id, l.lot_no]));
  const total = (lines ?? []).reduce((a, l) => a + l.bags, 0);
  const tonnes = (lines ?? []).reduce((a, l) => a + l.bags * Number(pn.get(l.product_id)?.bag_size_kg ?? 0), 0) / 1000;
  const msg = `Henix Feeds ${s.number}\nTruck ${s.truck_plate}${s.driver_name ? `, driver ${s.driver_name}` : ""}\nLoaded ${fmtDate(s.date_loaded)} for ${to?.name}\n` +
    (lines ?? []).map((l) => `${l.bags} x ${pn.get(l.product_id)?.name} (lot ${ln.get(l.lot_id)})`).join("\n") + `\nTotal ${total} bags, ${tonnes.toFixed(1)} t`;
  return (
    <Shell ctx={c} title={`${s.number} · ${s.truck_plate}`} back="/mill/cargo">
      <Flash sp={sp} />
      <div className="kpis">
        <div className="kpi"><small>Bags</small><b>{total.toLocaleString("en-US")}</b></div>
        <div className="kpi"><small>Tonnes</small><b>{tonnes.toFixed(1)}</b></div>
        <div className="kpi"><small>In {to?.name}</small><b>{rec?.status === "posted" ? `Received (${rec.number})` : "On the way"}</b></div>
      </div>
      <p className="muted">Loaded {fmtDate(s.date_loaded)}{s.driver_name ? ` · ${s.driver_name}` : ""}{s.driver_phone ? ` ${s.driver_phone}` : ""}{s.waybill_ref ? ` · waybill ${s.waybill_ref}` : ""}{s.rate_per_usd ? ` · rate ${Number(s.rate_per_usd)} KES/USD` : ""}</p>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>Product</th><th>Lot (batch)</th><th className="right">Bags</th><th className="right">Cost / bag</th></tr></thead>
          <tbody>{(lines ?? []).map((l) => <tr key={l.id}><td>{pn.get(l.product_id)?.name}</td><td>{ln.get(l.lot_id)}</td><td className="right">{l.bags}</td><td className="right"><Money minor={l.cost_per_bag_minor} currency={l.currency} /></td></tr>)}</tbody>
        </table>
      </div>
      <div className="row" style={{ marginBottom: 12 }}>
        <a className="btn" href={`/mill/cargo/${id}/sheet`}>Download loading sheet (Excel)</a>
        <a className="btn secondary" href={`/mill/cargo/${id}/print`}>Print packing list and labels</a>
        <a className="btn secondary" href={`/mill/labels?shipment=${id}`}>Print bag labels (QR)</a>
      </div>
      <div className="card"><h2>Send to the driver or Mogadishu on WhatsApp</h2><WaSend phone={s.driver_phone} text={msg} /></div>
    </Shell>
  );
}
