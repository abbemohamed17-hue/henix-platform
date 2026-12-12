import Link from "next/link";
import { Flash, Money, Shell } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { fmtDate } from "@/lib/format";
import { label, millCtx, SUPPLIER_KINDS } from "@/lib/mill";
import { supabaseServer } from "@/lib/supabase/server";
import { addSupplier } from "../actions";

export default async function SuppliersPage({ searchParams }: { searchParams: SP }) {
  const c = await millCtx(["owner", "storekeeper", "gate_clerk"], "mill");
  const { me } = c;
  const sp = await searchParams;
  const q = one(sp.q).replace(/[%,()]/g, "");
  const sb = await supabaseServer();
  let query = sb.from("supplier_balances").select("*").eq("branch_id", me.branch.id).order("name").limit(300);
  if (q) query = query.or(`name.ilike.%${q}%,phone.ilike.%${q}%,location.ilike.%${q}%`);
  const { data } = await query;
  const list = data ?? [];
  const seeMoney = me.role === "owner" || me.role === "accountant";
  const owed = list.reduce((a, x) => a + Number(x.owed_minor), 0);
  return (
    <Shell ctx={c} title="Suppliers and farmers" back="/">
      <Flash sp={sp} />
      <div className="kpis">
        <div className="kpi"><small>Suppliers</small><b>{list.length}</b></div>
        {seeMoney && <div className="kpi"><small>Owed to suppliers</small><b><Money minor={owed} currency={me.branch.currency} /></b></div>}
      </div>
      <form className="row" style={{ marginBottom: 12 }}>
        <input name="q" defaultValue={q} placeholder="Search name, phone or place" style={{ flex: 1 }} />
        <button className="btn secondary" type="submit">Search</button>
      </form>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>Supplier</th><th>Type</th><th>Location</th><th>Phone</th><th>Last delivery</th>{seeMoney && <th className="right">Owed</th>}</tr></thead>
          <tbody>
            {list.map((x) => (
              <tr key={x.supplier_id}>
                <td><Link href={`/mill/suppliers/${x.supplier_id}`}>{x.name}</Link></td>
                <td>{label(x.kind)}</td><td>{x.location}</td><td>{x.phone}</td><td>{fmtDate(x.last_delivery)}</td>
                {seeMoney && <td className="right">{Number(x.owed_minor) > 0 ? <b><Money minor={x.owed_minor} currency={x.currency} /></b> : <span className="badge ok">Paid</span>}</td>}
              </tr>
            ))}
          </tbody>
        </table>
        {!list.length && <p className="muted">No suppliers yet.</p>}
      </div>
      {(me.role === "owner" || me.role === "storekeeper") && (
        <div className="card">
          <h2>Add a supplier or farmer</h2>
          <form action={addSupplier}>
            <div className="form-grid">
              <div className="field"><label>Name</label><input name="name" required /></div>
              <div className="field"><label>Type</label><select name="kind">{SUPPLIER_KINDS.map((k) => <option key={k} value={k}>{label(k)}</option>)}</select></div>
              <div className="field"><label>Phone</label><input name="phone" inputMode="tel" /></div>
              <div className="field"><label>Location</label><input name="location" /></div>
              <div className="field"><label>Note</label><input name="note" /></div>
            </div>
            <button className="btn" type="submit">Save</button>
          </form>
        </div>
      )}
    </Shell>
  );
}
