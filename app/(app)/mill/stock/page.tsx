import { Money, Shell } from "@/components/Shell";
import { fmtDate } from "@/lib/format";
import { millCtx } from "@/lib/mill";
import { supabaseServer } from "@/lib/supabase/server";

export default async function MillStockPage() {
  const c = await millCtx(["owner", "storekeeper", "production_operator"], "mill");
  const { me } = c;
  const sb = await supabaseServer();
  const [{ data: byProduct }, { data: lots }, { data: products }] = await Promise.all([
    sb.from("mill_stock_by_product").select("*").eq("branch_id", me.branch.id).order("name"),
    sb.from("stock_by_lot").select("lot_id, lot_no, received_on, bags_initial, bags, cost_per_bag_minor, currency, product_id")
      .eq("branch_id", me.branch.id).gt("bags", 0).order("received_on"),
    sb.from("products").select("id, name"),
  ]);
  const { data: heldRows } = await sb.rpc("blocked_lots", { p_branch: me.branch.id });
  const held = new Set(((heldRows ?? []) as unknown as (string | { blocked_lots: string })[]).map((x) => (typeof x === "string" ? x : x.blocked_lots)));
  const pn = new Map((products ?? []).map((p) => [p.id, p.name]));
  const seeCost = me.role === "owner" || me.role === "accountant";
  const total = (byProduct ?? []).reduce((a, p) => a + Number(p.bags), 0);
  return (
    <Shell ctx={c} title="Finished goods store" back="/">
      <p className="muted">Bags made at Nairobi and not yet loaded. Each lot is one production batch; the oldest lot is loaded first.</p>
      <div className="kpis">
        <div className="kpi"><small>Bags in store</small><b>{total.toLocaleString("en-US")}</b></div>
        <div className="kpi"><small>Tonnes</small><b>{((byProduct ?? []).reduce((a, p) => a + Number(p.bags) * Number(p.bag_size_kg), 0) / 1000).toFixed(1)}</b></div>
      </div>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>Product</th><th className="right">Bags</th></tr></thead>
          <tbody>{(byProduct ?? []).filter((p) => Number(p.bags) > 0).map((p) => <tr key={p.product_id}><td>{p.name}</td><td className="right">{Number(p.bags).toLocaleString("en-US")}</td></tr>)}</tbody>
        </table>
        {!total && <p className="muted">No bags in store.</p>}
      </div>
      <h2>Lots</h2>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>Lot (batch)</th><th>Made</th><th>Product</th><th className="right">Made</th><th className="right">Left</th>{seeCost && <th className="right">Raw cost / bag</th>}</tr></thead>
          <tbody>
            {((lots ?? []) as unknown as { lot_id: string; lot_no: string; received_on: string; bags_initial: number; bags: number; cost_per_bag_minor: number; currency: string; product_id: string }[]).map((l) => (
              <tr key={l.lot_id}><td><a href={`/lots/${l.lot_id}`}>{l.lot_no}</a>{held.has(l.lot_id) && <> <span className="badge warn">On hold</span></>}</td><td>{fmtDate(l.received_on)}</td><td>{pn.get(l.product_id)}</td>
                <td className="right">{l.bags_initial}</td><td className="right"><b>{l.bags}</b></td>
                {seeCost && <td className="right"><Money minor={l.cost_per_bag_minor} currency={l.currency} /></td>}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
