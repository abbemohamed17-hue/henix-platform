import Link from "next/link";
import { Flash, Money, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { fmtDate } from "@/lib/format";
import { kg, label, MATERIAL_KINDS, millCtx, tonnes } from "@/lib/mill";
import { supabaseServer } from "@/lib/supabase/server";
import { addMaterial, setReorderLevel } from "../actions";

export default async function RawStorePage({ searchParams }: { searchParams: SP }) {
  const c = await millCtx(["owner", "storekeeper", "production_operator", "gate_clerk"], "mill");
  const { me } = c;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const [{ data: stock }, { data: lots }, { data: negLots }, { data: holds }] = await Promise.all([
    sb.from("raw_stock").select("*").eq("branch_id", me.branch.id).order("name"),
    sb.from("raw_by_delivery").select("*").eq("branch_id", me.branch.id).gt("kg_left", 0).order("received_on"),
    sb.from("raw_by_delivery").select("*").eq("branch_id", me.branch.id).lt("kg_left", 0).order("received_on"),
    sb.from("qc_holds").select("delivery_id, status, reason").eq("branch_id", me.branch.id).not("delivery_id", "is", null).in("status", ["on_hold", "rejected"]),
  ]);
  const held = new Map((holds ?? []).map((h) => [h.delivery_id as string, h]));
  const seeMoney = me.role === "owner" || me.role === "accountant";
  const total = (stock ?? []).reduce((a, x) => a + Number(x.kg), 0);
  const value = (lots ?? []).reduce((a, l) => a + Number(l.kg_left) * Number(l.price_per_kg_minor ?? 0), 0);
  const low = (stock ?? []).filter((x) => x.is_low && x.reorder_level_kg > 0);
  return (
    <Shell ctx={c} title="Raw store" back="/">
      <Flash sp={sp} />
      <p className="muted">Kilos in store = accepted deliveries minus what production used. Every change is a row in the stock ledger; nothing is typed over.</p>
      <div className="kpis">
        <div className="kpi"><small>Raw material in store</small><b>{tonnes(total)}</b></div>
        {seeMoney && <div className="kpi"><small>Value at purchase price</small><b><Money minor={value} currency={me.branch.currency} /></b></div>}
        <div className="kpi"><small>Running low</small><b>{low.length}</b></div>
      </div>
      {(negLots ?? []).map((l) => (
        <div key={l.delivery_id} className="notice warn">⚠ Stock error: {l.material} delivery {l.number} shows {kg(l.kg_left)} left (below zero). More was used than was received. Check the production batches and the delivery weights.</div>
      ))}
      {low.map((x) => <div key={x.material_id} className="notice warn">⚠ {x.name} is low: {kg(x.kg)} left (warning at {kg(x.reorder_level_kg)}).</div>)}
      <div className="card table-wrap">
        <table>
          <thead><tr><th>Material</th><th>Type</th><th className="right">In store</th><th className="right">≈ bags</th><th className="right">Warn below</th>{me.role === "owner" && <th />}</tr></thead>
          <tbody>
            {(stock ?? []).map((x) => (
              <tr key={x.material_id}>
                <td>{x.name}</td><td>{label(x.kind)}</td>
                <td className="right">{x.is_low && x.reorder_level_kg > 0 ? <span className="badge warn">{kg(x.kg)}</span> : kg(x.kg)}</td>
                <td className="right">{x.bag_kg ? Math.floor(x.kg / Number(x.bag_kg)).toLocaleString("en-US") : ""}</td>
                <td className="right">{kg(x.reorder_level_kg)}</td>
                {me.role === "owner" && (
                  <td><form action={setReorderLevel} className="row"><input type="hidden" name="material_id" value={x.material_id} />
                    <input name="reorder_level_kg" inputMode="numeric" placeholder="kg" style={{ width: 90 }} /><button className="btn small secondary" type="submit">Set</button></form></td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {!stock?.length && <p className="muted">No raw materials yet.</p>}
      </div>

      {held.size > 0 && <div className="notice warn">⚠ {held.size} deliver{held.size === 1 ? "y is" : "ies are"} on hold after a lab test. Do not use them until the owner or storekeeper releases them (see <Link href="/quality">Lab and on hold</Link>).</div>}
      <h2>Raw lots (one per accepted delivery, used oldest first)</h2>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>GRN</th><th>Received</th><th>Material</th><th>Supplier</th><th className="right">Delivered</th><th className="right">Left</th>{seeMoney && <th className="right">Price / kg</th>}</tr></thead>
          <tbody>
            {(lots ?? []).map((l) => (
              <tr key={l.delivery_id}><td><Link href={`/lots/intake/${l.delivery_id}`}>{l.number}</Link>{held.has(l.delivery_id) && <> <span className="badge warn" title={held.get(l.delivery_id)?.reason}>{held.get(l.delivery_id)?.status === "rejected" ? "Rejected" : "On hold"}</span></>}</td><td>{fmtDate(l.received_on)}</td><td>{l.material}</td><td>{l.supplier}</td>
                <td className="right">{kg(l.net_kg)}</td><td className="right"><b>{kg(l.kg_left)}</b></td>
                {seeMoney && <td className="right"><Money minor={l.price_per_kg_minor} currency={l.currency ?? me.branch.currency} /></td>}</tr>
            ))}
          </tbody>
        </table>
        {!lots?.length && <p className="muted">Nothing in store.</p>}
      </div>

      {me.role === "owner" && (
        <div className="card">
          <h2>Add a raw material</h2>
          <form action={addMaterial}>
            <div className="form-grid">
              <div className="field"><label>Name</label><input name="name" required placeholder="Yellow maize" /></div>
              <div className="field"><label>Type</label><select name="kind">{MATERIAL_KINDS.map((k) => <option key={k} value={k}>{label(k)}</option>)}</select></div>
              <div className="field"><label>Usual sack (kg, optional)</label><input name="bag_kg" inputMode="decimal" /></div>
              <div className="field"><label>Warn below (kg, optional)</label><input name="reorder_level_kg" inputMode="numeric" /></div>
            </div>
            <button className="btn" type="submit">Save</button>
          </form>
        </div>
      )}
    </Shell>
  );
}
