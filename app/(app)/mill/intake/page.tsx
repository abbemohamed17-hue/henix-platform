import Link from "next/link";
import { Flash, Money, Shell } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { fmtDate , todayLocal } from "@/lib/format";
import { kg, millCtx } from "@/lib/mill";
import { supabaseServer } from "@/lib/supabase/server";
import { addDelivery, cancelNotice, decideDelivery } from "../actions";
import { AFLATOXIN_LIMIT_PPB, MOISTURE_LIMIT_PCT } from "@/lib/quality";

type D = {
  id: string; number: string; received_on: string; gross_kg: number; tare_kg: number; net_kg: number; bag_count: number | null;
  moisture_pct: number | null; aflatoxin_ppb: number | null; grade: string | null; status: string; value_minor: number | null; currency: string | null;
  price_per_kg_minor: number | null; decision_note: string | null; vehicle_plate: string | null;
  supplier_id: string; material_id: string; suppliers: { name: string } | null; materials: { name: string } | null;
};

export default async function IntakePage({ searchParams }: { searchParams: SP }) {
  const c = await millCtx(["owner", "storekeeper", "gate_clerk"], "mill");
  const { me } = c;
  const sp = await searchParams;
  const show = one(sp.show) || "all";
  const sb = await supabaseServer();
  const today = todayLocal();
  let q = sb.from("deliveries").select("*, suppliers(name), materials(name)").eq("branch_id", me.branch.id)
    .order("created_at", { ascending: false }).limit(100);
  if (show !== "all") q = q.eq("status", show);
  const [{ data: rows }, { data: suppliers }, { data: materials }, { data: prices }, { data: notices }] = await Promise.all([
    q,
    sb.from("suppliers").select("id, name").eq("branch_id", me.branch.id).eq("is_active", true).order("name"),
    sb.from("materials").select("id, name").eq("is_active", true).order("name"),
    me.role === "owner"
      ? sb.from("supplier_prices").select("supplier_id, material_id, price_per_kg_minor").eq("branch_id", me.branch.id).order("valid_from", { ascending: false })
      : Promise.resolve({ data: [] as { supplier_id: string; material_id: string; price_per_kg_minor: number }[] }),
    sb.from("supplier_notices").select("id, supplier_id, material_id, bags, qty_kg, vehicle_plate, driver_phone, expected_on, note, suppliers(name), materials(name)")
      .eq("branch_id", me.branch.id).eq("status", "announced").order("expected_on"),
  ]);
  const from = one(sp.notice) ? (notices ?? []).find((n) => n.id === one(sp.notice)) : undefined;
  const list = (rows ?? []) as unknown as D[];
  const pending = list.filter((d) => d.status === "pending");
  const lastPrice = (d: D) => (prices ?? []).find((p) => p.supplier_id === d.supplier_id && p.material_id === d.material_id)?.price_per_kg_minor;
  const todayKg = list.filter((d) => d.received_on === today && d.status !== "rejected").reduce((a, d) => a + d.net_kg, 0);
  const canRecord = me.role !== "accountant";

  return (
    <Shell ctx={c} title="Raw material intake" back="/">
      <Flash sp={sp} />
      <p className="muted">Every truck at the gate: weighed full and empty, moisture tested, then accepted or rejected by the manager. Only accepted kg enter the raw store.</p>
      <div className="kpis">
        <div className="kpi"><small>Received today</small><b>{kg(todayKg)}</b></div>
        <div className="kpi"><small>Waiting for decision</small><b>{pending.length}</b></div>
      </div>

      {!!notices?.length && (<>
        <h2>Announced by suppliers</h2>
        {notices.map((n) => (
          <div className="card" key={n.id}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <b>{(n.suppliers as unknown as { name: string } | null)?.name} · {(n.materials as unknown as { name: string } | null)?.name}</b>
              <span className={`badge ${n.expected_on <= today ? "warn" : ""}`}>{n.expected_on <= today ? "Due" : fmtDate(n.expected_on)}</span>
            </div>
            <p>{n.bags ? `${n.bags} bags` : ""}{n.bags && n.qty_kg ? " · " : ""}{n.qty_kg ? kg(n.qty_kg) : ""}
              {n.vehicle_plate ? ` · truck ${n.vehicle_plate}` : ""}{n.driver_phone ? ` · driver ${n.driver_phone}` : ""}{n.note ? <><br />{n.note}</> : null}</p>
            {canRecord && <div className="row">
              <Link className="btn small" href={`/mill/intake?notice=${n.id}#record`}>Truck arrived: count and weigh</Link>
              <form action={cancelNotice}><input type="hidden" name="notice_id" value={n.id} /><button className="btn small secondary" type="submit">Did not come</button></form>
            </div>}
          </div>
        ))}
      </>)}

      {canRecord && (
        <details className="card" id="record" open={pending.length === 0 || !!from}>
          <summary><b>Record a delivery</b></summary>
          {!suppliers?.length || !materials?.length ? (
            <p className="muted">First add a <Link href="/mill/suppliers">supplier</Link>{me.role === "owner" && <> and a <Link href="/mill/raw-store">raw material</Link></>}.</p>
          ) : (
            <form action={addDelivery}>
              {from && <><input type="hidden" name="notice_id" value={from.id} />
                <div className="notice">From the supplier's notice: {from.bags ? `${from.bags} bags` : ""}{from.bags && from.qty_kg ? " · " : ""}{from.qty_kg ? kg(from.qty_kg) : ""}. Count the bags and weigh the truck; write what you find.</div></>}
              <div className="form-grid">
                <div className="field"><label>Supplier</label><select name="supplier_id" required defaultValue={from?.supplier_id}>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
                <div className="field"><label>Material</label><select name="material_id" required defaultValue={from?.material_id}>{materials.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>
                <div className="field"><label>Gross weight, full truck (kg)</label><input name="gross_kg" inputMode="numeric" required /></div>
                <div className="field"><label>Tare, empty truck (kg)</label><input name="tare_kg" inputMode="numeric" defaultValue="0" /></div>
                <div className="field"><label>Bags counted{from?.bags ? ` (announced ${from.bags})` : " (optional)"}</label><input name="bag_count" inputMode="numeric" /></div>
                <div className="field"><label>Moisture % (optional)</label><input name="moisture_pct" inputMode="decimal" placeholder="13.5" /></div>
                <div className="field"><label>Aflatoxin ppb (optional)</label><input name="aflatoxin_ppb" inputMode="decimal" placeholder="4.5" /><small className="muted">Warning above {AFLATOXIN_LIMIT_PPB} ppb.</small></div>
                <div className="field"><label>Grade (optional)</label><input name="grade" placeholder="A" /></div>
                <div className="field"><label>Truck plate (optional)</label><input name="vehicle_plate" defaultValue={from?.vehicle_plate ?? ""} /></div>
                <div className="field"><label>Weighbridge ticket (optional)</label><input name="ticket_ref" /></div>
                <div className="field"><label>Date</label><input type="date" name="received_on" defaultValue={today} /></div>
              </div>
              <button className="btn" type="submit">Save delivery</button>
            </form>
          )}
        </details>
      )}

      {pending.length > 0 && <h2>Waiting for decision</h2>}
      {pending.map((d) => (
        <div className="card" key={d.id}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <b>{d.number} · {d.materials?.name}</b><span className="badge warn">Pending</span>
          </div>
          <p>{d.suppliers?.name} · {fmtDate(d.received_on)}{d.vehicle_plate ? ` · ${d.vehicle_plate}` : ""}<br />
            {kg(d.gross_kg)} − {kg(d.tare_kg)} = <b>{kg(d.net_kg)} net</b>
            {d.bag_count ? ` · ${d.bag_count} bags` : ""}{d.moisture_pct != null ? ` · moisture ${d.moisture_pct}%` : ""}{d.aflatoxin_ppb != null ? ` · aflatoxin ${d.aflatoxin_ppb} ppb` : ""}{d.grade ? ` · grade ${d.grade}` : ""}</p>
          {((d.aflatoxin_ppb ?? 0) > AFLATOXIN_LIMIT_PPB || (d.moisture_pct ?? 0) > MOISTURE_LIMIT_PCT) && (
            <p className="notice warn">Quality warning: {(d.aflatoxin_ppb ?? 0) > AFLATOXIN_LIMIT_PPB ? `aflatoxin above ${AFLATOXIN_LIMIT_PPB} ppb. ` : ""}
              {(d.moisture_pct ?? 0) > MOISTURE_LIMIT_PCT ? `moisture above ${MOISTURE_LIMIT_PCT}%. ` : ""}Check before accepting.</p>
          )}
          {me.role === "owner" ? (
            <form action={decideDelivery} className="form-grid">
              <input type="hidden" name="delivery_id" value={d.id} />
              <div className="field"><label>Price per kg ({me.branch.currency})</label>
                <input name="price" inputMode="decimal" defaultValue={lastPrice(d) != null ? (Number(lastPrice(d)) / 100).toFixed(2) : ""} /></div>
              <div className="field"><label>Note (needed to reject)</label><input name="note" /></div>
              <div className="row" style={{ alignSelf: "flex-end" }}>
                <button className="btn" name="decision" value="accept" type="submit">Accept into store</button>
                <button className="btn danger" name="decision" value="reject" type="submit">Reject</button>
              </div>
            </form>
          ) : <p className="muted">The manager accepts or rejects it.</p>}
        </div>
      ))}

      <div className="row" style={{ margin: "12px 0" }}>
        {["all", "pending", "accepted", "rejected"].map((x) => (
          <Link key={x} href={`/mill/intake?show=${x}`} className={`btn small ${show === x ? "" : "secondary"}`}>{x[0].toUpperCase() + x.slice(1)}</Link>
        ))}
      </div>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>GRN</th><th>Date</th><th>Supplier</th><th>Material</th><th className="right">Net</th><th>Moisture</th><th className="right">Value</th><th>Status</th></tr></thead>
          <tbody>
            {list.map((d) => (
              <tr key={d.id}>
                <td><Link href={`/lots/intake/${d.id}`}>{d.number}</Link></td><td>{fmtDate(d.received_on)}</td>
                <td><Link href={`/mill/suppliers/${d.supplier_id}`}>{d.suppliers?.name}</Link></td><td>{d.materials?.name}</td>
                <td className="right">{kg(d.net_kg)}</td><td>{d.moisture_pct != null ? `${d.moisture_pct}%` : ""}</td>
                <td className="right">{d.value_minor != null && <Money minor={d.value_minor} currency={d.currency ?? me.branch.currency} />}</td>
                <td><span className={`badge ${d.status === "accepted" ? "ok" : d.status === "pending" ? "warn" : ""}`} title={d.decision_note ?? ""}>{d.status}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!list.length && <p className="muted">No deliveries yet.</p>}
      </div>
    </Shell>
  );
}
