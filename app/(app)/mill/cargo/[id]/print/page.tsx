import { notFound } from "next/navigation";
import { PrintButton } from "@/components/PrintButton";
import { Shell } from "@/components/Shell";
import { appUrl, fmtDate } from "@/lib/format";
import { millCtx } from "@/lib/mill";
import { qrSvg } from "@/lib/qr";
import { supabaseServer } from "@/lib/supabase/server";

/** Packing list (A4) plus one label per product/lot, for the truck to Mogadishu. Print from the browser. */
export default async function PrintShipment({ params }: { params: Promise<{ id: string }> }) {
  const c = await millCtx(["owner", "storekeeper"], "mill");
  const { id } = await params;
  const sb = await supabaseServer();
  const { data: s } = await sb.from("shipments").select("*").eq("id", id).maybeSingle();
  if (!s) notFound();
  const [{ data: lines }, { data: products }, { data: to }, { data: lots }, { data: handler }] = await Promise.all([
    sb.from("shipment_lines").select("*").eq("shipment_id", id),
    sb.from("products").select("id, name, bag_size_kg"),
    sb.from("branches").select("name, code").eq("id", s.to_branch_id).maybeSingle(),
    sb.from("finished_lots").select("id, lot_no").eq("branch_id", s.branch_id),
    sb.from("stock_handlers").select("staff(staff_no, full_name)").eq("ref_table", "shipments").eq("ref_id", id).maybeSingle(),
  ]);
  const pn = new Map((products ?? []).map((p) => [p.id, p]));
  const ln = new Map((lots ?? []).map((l) => [l.id, l.lot_no]));
  const total = (lines ?? []).reduce((a, l) => a + l.bags, 0);
  const kg = (lines ?? []).reduce((a, l) => a + l.bags * Number(pn.get(l.product_id)?.bag_size_kg ?? 0), 0);
  // the QR opens the receipt in the receiving branch, where the bags are counted
  const qr = await qrSvg(s.receipt_id ? `${appUrl()}/receipts/${s.receipt_id}` : `${appUrl()}/receipts`);
  const by = (handler?.staff as unknown as { staff_no: string; full_name: string } | null);
  return (
    <Shell ctx={c} title={`Print ${s.number}`} back={`/mill/cargo/${id}`}>
      <div className="row no-print" style={{ marginBottom: 12 }}><PrintButton label="Print packing list and labels" />
        <a className="btn secondary" href={`/mill/labels?shipment=${id}`}>Print bag labels (QR)</a></div>
      <div className="paper">
        <div className="paper-head">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {c.me.company.logo_url && <img src={c.me.company.logo_url} alt={c.me.company.short_name} />}<b>PACKING LIST</b>
        </div>
        <div className="paper-title"><h1>{s.number}</h1><span>{fmtDate(s.date_loaded)}</span></div>
        <dl className="paper-meta">
          <dt>From</dt><dd>{c.me.branch.name}</dd>
          <dt>To</dt><dd>{to?.name}</dd>
          <dt>Truck</dt><dd>{s.truck_plate}{s.driver_name ? ` · ${s.driver_name}` : ""}{s.driver_phone ? ` ${s.driver_phone}` : ""}</dd>
          {s.waybill_ref && <><dt>Waybill</dt><dd>{s.waybill_ref}</dd></>}
          {by && <><dt>Loaded by</dt><dd>{by.staff_no} {by.full_name}</dd></>}
        </dl>
        <table className="paper-lines">
          <thead><tr><th>#</th><th>Product</th><th>Lot (batch)</th><th className="right">Bags sent</th><th className="right">Counted on arrival</th></tr></thead>
          <tbody>
            {(lines ?? []).map((l, i) => (
              <tr key={l.id}><td>{i + 1}</td><td>{pn.get(l.product_id)?.name}</td><td>{ln.get(l.lot_id)}</td><td className="right">{l.bags}</td><td className="right">________</td></tr>
            ))}
          </tbody>
        </table>
        <div className="paper-totals">
          <div className="grand"><span>Total</span><b>{total.toLocaleString("en-US")} bags · {(kg / 1000).toFixed(1)} t</b></div>
        </div>
        <div className="row" style={{ padding: "16px 18px 0", alignItems: "flex-end", justifyContent: "space-between" }}>
          <div className="small">
            Loaded by (sign): ____________________<br /><br />
            Driver (sign): ____________________<br /><br />
            Received in {to?.name ?? "Mogadishu"} (sign): ____________________
          </div>
          <div style={{ width: 120, textAlign: "center" }} className="small">
            <div dangerouslySetInnerHTML={{ __html: qr }} />Scan to count and receive
          </div>
        </div>
      </div>

      <div className="labels">
        {(lines ?? []).map((l) => (
          <div key={l.id} className="label">
            <div className="label-top"><b>HENIX FEEDS</b><span>{s.number}</span></div>
            <div className="label-product">{pn.get(l.product_id)?.name}</div>
            <div className="label-grid">
              <span>Lot</span><b>{ln.get(l.lot_id)}</b>
              <span>Bags</span><b>{l.bags}</b>
              <span>To</span><b>{to?.name}</b>
              <span>Truck</span><b>{s.truck_plate}</b>
              <span>Loaded</span><b>{fmtDate(s.date_loaded)}</b>
            </div>
          </div>
        ))}
      </div>
    </Shell>
  );
}
