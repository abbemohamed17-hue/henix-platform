import Link from "next/link";
import { Flash, Shell } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { fmtDate } from "@/lib/format";
import { millCtx } from "@/lib/mill";
import { supabaseServer } from "@/lib/supabase/server";
import { createRecipe } from "../actions";
import { approveRecipe } from "./actions";

type R = { id: string; version: number; is_active: boolean; status: string; note: string | null; created_at: string; product_id: string;
  products: { name: string } | null; recipe_lines: { kg_per_tonne: number; materials: { name: string } | null }[] };

export default async function RecipesPage({ searchParams }: { searchParams: SP }) {
  const c = await millCtx(["owner", "storekeeper", "production_operator"]);
  const { me } = c;
  const sp = await searchParams;
  const all = one(sp.all) === "1";
  const sb = await supabaseServer();
  let q = sb.from("recipes").select("id, version, is_active, status, note, created_at, product_id, products(name), recipe_lines(kg_per_tonne, materials(name))")
    .eq("branch_id", me.branch.id).order("version", { ascending: false });
  if (!all) q = q.or("is_active.eq.true,status.eq.draft");   // drafts wait for approval: always show them
  const [{ data }, { data: products }, { data: materials }] = await Promise.all([
    q,
    sb.from("products").select("id, name").eq("is_active", true).order("name"),
    sb.from("materials").select("id, name").eq("is_active", true).order("name"),
  ]);
  const recipes = ((data ?? []) as unknown as R[]).sort((a, b) => (a.products?.name ?? "").localeCompare(b.products?.name ?? ""));
  return (
    <Shell ctx={c} title="Recipes" back="/">
      <Flash sp={sp} />
      <p className="muted">The plan for each product, in kg per tonne of feed. A new batch fills its raw materials from the recipe; the operator records what was really used. A recipe that has been used is never changed: a new version replaces it.</p>
      <p className="row"><a href={all ? "/mill/recipes" : "/mill/recipes?all=1"}>{all ? "Show recipes in use only" : "Show old versions too"}</a>
        <Link href="/mill/recipes/materials">Nutrients and prices</Link></p>
      <div className="grid2">
        {recipes.map((r) => {
          const total = r.recipe_lines.reduce((a, l) => a + Number(l.kg_per_tonne), 0);
          return (
            <div className="card" key={r.id}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <b>{r.products?.name}</b>
                <span className={`badge ${r.is_active ? "ok" : r.status === "draft" ? "warn" : ""}`}>v{r.version} {r.is_active ? "in use" : r.status === "draft" ? "draft, not approved" : "old"}</span>
              </div>
              <table><tbody>
                {[...r.recipe_lines].sort((a, b) => b.kg_per_tonne - a.kg_per_tonne).map((l) => (
                  <tr key={l.materials?.name}><td>{l.materials?.name}</td><td className="right">{Number(l.kg_per_tonne).toLocaleString("en-US")} kg</td>
                    <td className="right muted">{(Number(l.kg_per_tonne) / 10).toFixed(1)}%</td></tr>
                ))}
                <tr><td><b>Total per tonne</b></td><td className="right"><b>{total.toLocaleString("en-US")} kg</b></td><td className="right">{Math.round(total) !== 1000 && <span className="badge warn">not 1,000</span>}</td></tr>
              </tbody></table>
              <small className="muted">Since {fmtDate(r.created_at)}{r.note ? ` · ${r.note}` : ""}</small>
              <div className="row" style={{ marginTop: 8 }}>
                <Link className="btn small secondary" href={`/mill/recipes/${r.id}/optimize`}>Cheapest mix</Link>
                {r.status === "draft" && me.role === "owner" && (
                  <form action={approveRecipe}><input type="hidden" name="recipe_id" value={r.id} />
                    <button className="btn small" type="submit">Approve and put in use</button></form>
                )}
              </div>
              {r.status === "draft" && <small className="muted">A draft is never used by production until the owner approves it.</small>}
            </div>
          );
        })}
      </div>
      {!recipes.length && <p className="muted">No recipes yet.</p>}

      {me.role === "owner" && (
        <div className="card">
          <h2>New recipe or new version</h2>
          <form action={createRecipe}>
            <div className="form-grid">
              <div className="field"><label>Product</label><select name="product_id" required>{(products ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
              <div className="field"><label>Note (optional)</label><input name="note" placeholder="Less fishmeal, price went up" /></div>
            </div>
            <p className="muted">Kg of each material in 1 tonne (1,000 kg) of feed. Leave unused rows empty.</p>
            {Array.from({ length: 10 }, (_, i) => (
              <div className="row" key={i} style={{ marginBottom: 6 }}>
                <select name="material_id" defaultValue="" style={{ flex: 2 }}><option value="">Material</option>{(materials ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
                <input name="kg_per_tonne" inputMode="decimal" placeholder="kg / tonne" style={{ flex: 1 }} />
              </div>
            ))}
            <button className="btn" type="submit">Save recipe</button>
          </form>
        </div>
      )}
    </Shell>
  );
}
