import { SubmitButton } from "@/components/SubmitButton";
import { RequestKey } from "@/components/RequestKey";
import { StaffNoField } from "@/components/StaffNoField";
import Link from "next/link";
import { Flash, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { fmtDate } from "@/lib/format";
import { millCtx } from "@/lib/mill";
import { supabaseServer } from "@/lib/supabase/server";
import { shipTruck } from "../actions";

export default async function CargoPage({ searchParams }: { searchParams: SP }) {
  const c = await millCtx(["owner", "storekeeper"], "mill");
  const { me } = c;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const [{ data: ships }, { data: stock }, { data: branches }] = await Promise.all([
    sb.from("shipments").select("id, number, date_loaded, truck_plate, driver_name, to_branch_id, receipt_id, shipment_lines(bags)")
      .eq("branch_id", me.branch.id).order("created_at", { ascending: false }).limit(50),
    sb.from("mill_stock_by_product").select("*").eq("branch_id", me.branch.id).gt("bags", 0).order("name"),
    sb.from("branches").select("id, name, code, currency").eq("kind", "sales").eq("is_active", true).order("code"),
  ]);
  const receiptIds = (ships ?? []).map((s) => s.receipt_id).filter(Boolean) as string[];
  const { data: receipts } = receiptIds.length ? await sb.from("receipts").select("id, status, number").in("id", receiptIds) : { data: [] };
  const rstatus = new Map((receipts ?? []).map((r) => [r.id, r]));
  const bname = new Map((branches ?? []).map((b) => [b.id, b.name]));
  const canShip = me.role === "owner" || me.role === "storekeeper";
  return (
    <Shell ctx={c} title="Trucks to Mogadishu" back="/">
      <Flash sp={sp} />
      <p className="muted">Load a truck here. The bags leave the Nairobi store (oldest lot first), the loading sheet is made for you, and Mogadishu sees the truck as a receipt to count and post. No more typing the Excel sheet by hand.</p>
      {canShip && (
        <div className="card">
          <h2>Load a truck</h2>
          {!stock?.length ? <p className="muted">No bags in the finished goods store. Post a <Link href="/mill/production">production batch</Link> first.</p> : (
            <form action={shipTruck}>
              <RequestKey />
              <div className="form-grid">
                <div className="field"><label>To</label><select name="to_branch_id">{(branches ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
                <div className="field"><label>Truck plate</label><input name="truck_plate" required placeholder="KDC 882L" /></div>
                <div className="field"><label>Driver</label><input name="driver" /></div>
                <div className="field"><label>Driver phone</label><input name="driver_phone" inputMode="tel" /></div>
                <div className="field"><label>Waybill (optional)</label><input name="waybill" /></div>
                <div className="field"><label>Exchange rate (KES per 1 USD)</label><input name="rate" inputMode="decimal" placeholder="129.50" /></div>
              </div>
              <table>
                <thead><tr><th>Product</th><th className="right">In store</th><th>Bags to load</th></tr></thead>
                <tbody>
                  {(stock ?? []).map((p) => (
                    <tr key={p.product_id}><td>{p.name}</td><td className="right">{Number(p.bags).toLocaleString("en-US")}</td>
                      <td><input type="hidden" name="product_id" value={p.product_id} /><input name="bags" inputMode="numeric" placeholder="0" style={{ width: 100 }} /></td></tr>
                  ))}
                </tbody>
              </table>
              <StaffNoField label="Staff number of who loaded the truck" />
              <SubmitButton className="btn" style={{ marginTop: 10 }}>Load truck</SubmitButton>
            </form>
          )}
        </div>
      )}
      <div className="card table-wrap">
        <table>
          <thead><tr><th>Loading sheet</th><th>Loaded</th><th>Truck</th><th>Driver</th><th>To</th><th className="right">Bags</th><th>Status</th></tr></thead>
          <tbody>
            {(ships ?? []).map((s) => {
              const r = s.receipt_id ? rstatus.get(s.receipt_id) : null;
              return (
                <tr key={s.id}>
                  <td><Link href={`/mill/cargo/${s.id}`}>{s.number}</Link></td><td>{fmtDate(s.date_loaded)}</td><td>{s.truck_plate}</td><td>{s.driver_name}</td>
                  <td>{bname.get(s.to_branch_id)}</td><td className="right">{(s.shipment_lines ?? []).reduce((a: number, l: { bags: number }) => a + l.bags, 0).toLocaleString("en-US")}</td>
                  <td><span className={`badge ${r?.status === "posted" ? "ok" : "warn"}`}>{r?.status === "posted" ? "Received" : "On the way"}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!ships?.length && <p className="muted">No trucks yet.</p>}
      </div>
    </Shell>
  );
}
