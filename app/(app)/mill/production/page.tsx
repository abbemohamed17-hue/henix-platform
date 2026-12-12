import Link from "next/link";
import { Flash, Shell } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { fmtDate , todayLocal } from "@/lib/format";
import { millCtx } from "@/lib/mill";
import { supabaseServer } from "@/lib/supabase/server";
import { createBatch } from "../actions";

export default async function ProductionPage({ searchParams }: { searchParams: SP }) {
  const c = await millCtx(["owner", "storekeeper", "production_operator"], "mill");
  const { me } = c;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const today = todayLocal();
  const [{ data: batches }, { data: products }, { data: recipes }] = await Promise.all([
    sb.from("batches").select("id, number, produced_on, bags_out, status, products(name, bag_size_kg), recipes(version)")
      .eq("branch_id", me.branch.id).order("created_at", { ascending: false }).limit(100),
    sb.from("products").select("id, name").eq("is_active", true).order("name"),
    sb.from("recipes").select("product_id").eq("branch_id", me.branch.id).eq("is_active", true),
  ]);
  const list = (batches ?? []) as unknown as { id: string; number: string; produced_on: string; bags_out: number; status: string;
    products: { name: string; bag_size_kg: number } | null; recipes: { version: number } | null }[];
  const hasRecipe = new Set((recipes ?? []).map((r) => r.product_id));
  const posted = list.filter((b) => b.status === "posted");
  const todayBags = posted.filter((b) => b.produced_on === today).reduce((a, b) => a + b.bags_out, 0);
  const weekBags = posted.filter((b) => b.produced_on >= todayLocal(new Date(Date.now() - 6 * 864e5))).reduce((a, b) => a + b.bags_out, 0);
  const canMake = me.role === "owner" || me.role === "production_operator";
  // prefill from the production plan (/mill/plan): ?product=<id>&bags=<n>
  const preProduct = (products ?? []).some((p) => p.id === one(sp.product)) ? one(sp.product) : undefined;
  const preBags = /^\d{1,6}$/.test(one(sp.bags)) ? one(sp.bags) : undefined;
  return (
    <Shell ctx={c} title="Production batches" back="/">
      <Flash sp={sp} />
      <p className="muted">Each batch takes raw kg out of the store (oldest delivery first) and puts bags into the finished goods store with the batch number as lot number. That number follows the bag to Mogadishu.</p>
      <div className="kpis">
        <div className="kpi"><small>Bags today</small><b>{todayBags.toLocaleString("en-US")}</b></div>
        <div className="kpi"><small>Bags last 7 days</small><b>{weekBags.toLocaleString("en-US")}</b></div>
        <div className="kpi"><small>Drafts to post</small><b>{list.length - posted.length}</b></div>
      </div>
      {canMake && (
        <div className="card">
          <h2>New batch</h2>
          <form action={createBatch}>
            <div className="form-grid">
              <div className="field"><label>Product</label><select name="product_id" required defaultValue={preProduct}>
                {(products ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}{hasRecipe.has(p.id) ? "" : " (no recipe)"}</option>)}</select></div>
              <div className="field"><label>Bags produced</label><input name="bags" inputMode="numeric" required defaultValue={preBags} /></div>
              <div className="field"><label>Date</label><input type="date" name="produced_on" defaultValue={today} /></div>
              <div className="field"><label>Note (optional)</label><input name="note" placeholder="Shift A, pellet mill PM-1" /></div>
            </div>
            <button className="btn" type="submit">Make draft batch</button>
          </form>
        </div>
      )}
      <div className="card table-wrap">
        <table>
          <thead><tr><th>Batch / lot</th><th>Date</th><th>Product</th><th className="right">Bags</th><th className="right">Tonnes</th><th>Recipe</th><th>Status</th></tr></thead>
          <tbody>
            {list.map((b) => (
              <tr key={b.id}>
                <td><Link href={`/mill/production/${b.id}`}>{b.number}</Link></td><td>{fmtDate(b.produced_on)}</td><td>{b.products?.name}</td>
                <td className="right">{b.bags_out.toLocaleString("en-US")}</td>
                <td className="right">{((b.bags_out * Number(b.products?.bag_size_kg ?? 0)) / 1000).toFixed(1)}</td>
                <td>{b.recipes ? `v${b.recipes.version}` : ""}</td>
                <td><span className={`badge ${b.status === "posted" ? "ok" : "warn"}`}>{b.status}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!list.length && <p className="muted">No batches yet.</p>}
      </div>
    </Shell>
  );
}
