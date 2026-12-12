import Link from "next/link";
import { Flash, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { kg, millCtx } from "@/lib/mill";
import { loadPlan } from "@/lib/mill-plan-data";
import { supabaseServer } from "@/lib/supabase/server";

export default async function MillPlanPage({ searchParams }: { searchParams: SP }) {
  const c = await millCtx(["owner", "storekeeper", "production_operator"], "mill");
  const { me, t } = c;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const { rows, needs } = await loadPlan(sb, me.branch.id);
  const canMake = me.role === "owner" || me.role === "production_operator";
  const toMake = rows.filter((r) => r.makeBags > 0);
  const short = needs.filter((n) => n.shortKg > 0);
  return (
    <Shell ctx={c} title={t("mill.plan_title")} back="/">
      <Flash sp={sp} />
      <p className="muted">Bags to make = bags in open orders (not yet sent out) + the stock you want to keep (the low-stock level of the product) − finished bags at the mill. The raw material for those bags comes from the newest recipe.</p>
      <div className="kpis">
        <div className="kpi"><small>Bags to make</small><b>{toMake.reduce((a, r) => a + r.makeBags, 0).toLocaleString("en-US")}</b></div>
        <div className="kpi"><small>Products</small><b>{toMake.length}</b></div>
        <div className="kpi"><small>Raw materials short</small><b>{short.length}</b></div>
      </div>
      {short.map((n) => (
        <div key={n.materialId} className="notice warn">⚠ {n.name}: {kg(n.shortKg)} short ({kg(n.needKg)} needed, {kg(n.haveKg)} in store).</div>
      ))}
      <div className="card table-wrap">
        <table>
          <thead><tr><th>Product</th><th className="right">Open orders</th><th className="right">Keep</th><th className="right">In store</th><th className="right">To make</th>{canMake && <th />}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.productId}>
                <td>{r.name}{!r.hasRecipe && <div className="small"><span className="badge warn">no recipe</span></div>}</td>
                <td className="right">{r.openBags.toLocaleString("en-US")}{r.orders > 0 && <div className="muted small">{r.orders} order{r.orders > 1 ? "s" : ""}</div>}</td>
                <td className="right">{r.targetBags.toLocaleString("en-US")}</td>
                <td className="right">{r.stockBags.toLocaleString("en-US")}</td>
                <td className="right"><b>{r.makeBags.toLocaleString("en-US")}</b></td>
                {canMake && <td>{r.makeBags > 0 && <Link className="btn small secondary" href={`/mill/production?product=${r.productId}&bags=${r.makeBags}`}>Start batch</Link>}</td>}
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="muted">Nothing to plan: no recipes, open orders or stock levels yet.</p>}
      </div>

      <h2>Raw material for the plan</h2>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>Material</th><th className="right">Needed</th><th className="right">In store</th><th className="right">Short</th></tr></thead>
          <tbody>
            {needs.map((n) => (
              <tr key={n.materialId}>
                <td>{n.name}</td><td className="right">{kg(n.needKg)}</td><td className="right">{kg(n.haveKg)}</td>
                <td className="right">{n.shortKg > 0 ? <span className="badge warn">{kg(n.shortKg)}</span> : <span className="badge ok">enough</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!needs.length && <p className="muted">No raw material needed for the plan.</p>}
      </div>
      {short.length > 0 && me.role !== "production_operator" && <p><Link href="/mill/buy">What to buy →</Link></p>}
    </Shell>
  );
}
