import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash, Money, Shell } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { meets, NUTRIENTS, type NutrientKey } from "@/lib/lcf";
import { loadOptimizer } from "@/lib/lcf-data";
import { millCtx } from "@/lib/mill";
import { supabaseServer } from "@/lib/supabase/server";
import { saveCheapestDraft, saveRecipeLimits } from "../../actions";

const num = (k: NutrientKey, v: number) =>
  v.toLocaleString("en-US", { maximumFractionDigits: k === "me_kcal_kg" ? 0 : 2 });
const kgT = (v: number) => `${v.toLocaleString("en-US", { maximumFractionDigits: 2 })} kg`;

export default async function OptimizePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const c = await millCtx(["owner", "storekeeper", "production_operator"]);
  const { me } = c;
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const stock = one(sp.stock) === "1";
  const sb = await supabaseServer();
  const d = await loadOptimizer(sb, me.branch.id, id, stock);
  if (!d) notFound();
  const cur = me.branch.currency;
  const r = d.result;
  const canSave = me.role === "owner" || me.role === "production_operator";
  const isOwner = me.role === "owner";
  const byId = new Map(d.all.map((m) => [m.id, m]));
  const suggested = new Map(r.status === "optimal" ? r.lines.map((l) => [l.id, l.kgPerTonne]) : []);
  const rows = [...new Set([...d.current.map((l) => l.id), ...suggested.keys()])]
    .map((mid) => ({ mid, m: byId.get(mid), now: d.current.find((l) => l.id === mid)?.kgPerTonne ?? 0, next: suggested.get(mid) ?? 0 }))
    .sort((a, b) => b.next - a.next || b.now - a.now);
  const reqOf = new Map(d.requirements.map((q) => [q.nutrient, q]));
  const saving = r.status === "optimal" ? d.currentCost - r.costPerTonneMinor : 0;
  const stockHref = `/mill/recipes/${id}/optimize${stock ? "" : "?stock=1"}`;

  return (
    <Shell ctx={c} title={`Cheapest mix · ${d.productName} v${d.recipe.version}`} back="/mill/recipes">
      <Flash sp={sp} />
      <p className="muted">
        The cheapest mix of raw materials that still meets this recipe&apos;s requirements, at today&apos;s prices.
        It is only a suggestion: saving it makes a draft recipe that the owner must approve before production can use it.
      </p>
      <p className="row">
        <span className={`badge ${stock ? "ok" : ""}`}>{stock ? "Only materials in store" : "All priced materials"}</span>
        <Link href={stockHref}>{stock ? "Use all priced materials" : "Use only materials in store"}</Link>
        <Link href="/mill/recipes/materials">Nutrients and prices</Link>
      </p>

      <div className="kpis">
        <div className="kpi"><small>Now, per tonne</small><b><Money minor={d.currentCost} currency={cur} /></b></div>
        <div className="kpi"><small>Suggested, per tonne</small><b>{r.status === "optimal" ? <Money minor={r.costPerTonneMinor} currency={cur} /> : "—"}</b></div>
        <div className="kpi"><small>Now, per {d.bagKg} kg bag</small><b><Money minor={d.currentPerBag} currency={cur} /></b></div>
        <div className="kpi"><small>Suggested, per bag</small><b>{d.suggestedPerBag !== null ? <Money minor={d.suggestedPerBag} currency={cur} /> : "—"}</b></div>
      </div>
      {r.status === "optimal" && saving > 0 && (
        <div className="notice ok">Saves <Money minor={saving} currency={cur} /> per tonne (<Money minor={Math.round((saving * d.bagKg) / 1000)} currency={cur} /> per bag).</div>
      )}
      {r.status === "optimal" && saving <= 0 && <div className="notice info">The recipe in use is already as cheap as the requirements allow.</div>}

      {r.status === "infeasible" && (
        <div className="notice warn">
          <b>No mix meets all requirements.</b> These cannot all hold together; loosen one of them, add a material or set its price:
          <ul>{r.conflicts.map((x) => <li key={x.id}>{x.label}</li>)}</ul>
        </div>
      )}
      {r.status === "no_ingredients" && (
        <div className="notice warn">No raw material {stock ? "in store " : ""}has a price yet. Set prices on <Link href="/mill/recipes/materials">Nutrients and prices</Link>.</div>
      )}
      {r.status === "unbounded" && <div className="notice warn">The problem has no lowest cost. Check that no price is negative.</div>}

      {d.currentUnpriced.length > 0 && <div className="notice warn">No price for {d.currentUnpriced.join(", ")}: the cost of the recipe in use counts them as 0.</div>}
      {d.missingValues.length > 0 && <div className="notice warn">Missing nutrient values count as 0 for: {d.missingValues.join(", ")}. Fill them in on <Link href="/mill/recipes/materials">Nutrients and prices</Link>.</div>}
      {d.unpriced.length > 0 && <p className="muted">Left out, no price: {d.unpriced.map((x) => x.name).join(", ")}.</p>}
      {d.outOfStock.length > 0 && <p className="muted">Left out, nothing in store: {d.outOfStock.map((x) => x.name).join(", ")}.</p>}
      {d.droppedMinimums.length > 0 && <div className="notice warn">A minimum % is set for {d.droppedMinimums.map((x) => x.name).join(", ")}, but it is left out of this mix.</div>}

      <h2>Mix, kg per tonne</h2>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>Material</th><th className="right">Now</th><th className="right">Suggested</th><th className="right">Price / kg</th></tr></thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.mid}>
                <td>{x.m?.name ?? "?"}</td>
                <td className="right">{x.now ? kgT(x.now) : "—"}</td>
                <td className="right"><b>{x.next ? kgT(x.next) : "—"}</b></td>
                <td className="right">{x.m && x.m.pricePerKgMinor >= 0
                  ? <><Money minor={x.m.pricePerKgMinor} currency={cur} />{x.m.priceSource === "intake" && <> <span className="badge">last intake</span></>}</>
                  : <span className="badge warn">no price</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>Nutrients</h2>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>Nutrient</th><th className="right">Min</th><th className="right">Max</th><th className="right">Now</th><th className="right">Suggested</th></tr></thead>
          <tbody>
            {NUTRIENTS.map((n) => {
              const q = reqOf.get(n.key) ?? { nutrient: n.key, min: null, max: null };
              const now = d.currentNutrients[n.key];
              const next = r.status === "optimal" ? r.nutrients[n.key] : null;
              const cell = (v: number) => meets(v, q) ? num(n.key, v) : <span className="badge warn">{num(n.key, v)}</span>;
              return (
                <tr key={n.key}>
                  <td>{n.label} <small className="muted">{n.unit}</small></td>
                  <td className="right">{q.min ?? "—"}</td><td className="right">{q.max ?? "—"}</td>
                  <td className="right">{cell(now)}</td>
                  <td className="right">{next === null ? "—" : cell(next)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {canSave && r.status === "optimal" && (
        <div className="card">
          <h2>Save as draft recipe</h2>
          <p className="muted">Saves the suggested mix as the next version of {d.productName}, marked draft. The recipe in use stays in use. Production cannot use the draft until the owner approves it on the Recipes screen.</p>
          <form action={saveCheapestDraft}>
            <input type="hidden" name="recipe_id" value={id} />
            <input type="hidden" name="stock" value={stock ? "1" : ""} />
            <div className="field"><label>Note (optional)</label><input name="note" placeholder="Cheaper mix, soya price went up" maxLength={200} /></div>
            <button className="btn" type="submit">Save as draft recipe</button>
          </form>
        </div>
      )}

      {isOwner ? (
        <div className="card">
          <h2>Requirements for this recipe</h2>
          <p className="muted">Empty means no limit. Nutrients per kg of feed. Inclusion is the % of a material in the mix.</p>
          <form action={saveRecipeLimits}>
            <input type="hidden" name="recipe_id" value={id} />
            <input type="hidden" name="stock" value={stock ? "1" : ""} />
            <div className="table-wrap"><table>
              <thead><tr><th>Nutrient</th><th>Min</th><th>Max</th></tr></thead>
              <tbody>
                {NUTRIENTS.map((n) => {
                  const q = reqOf.get(n.key);
                  return (
                    <tr key={n.key}>
                      <td>{n.label} <small className="muted">{n.unit}</small></td>
                      <td><input name={`min_${n.key}`} inputMode="decimal" defaultValue={q?.min ?? ""} style={{ width: 90 }} /></td>
                      <td><input name={`max_${n.key}`} inputMode="decimal" defaultValue={q?.max ?? ""} style={{ width: 90 }} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table></div>
            <div className="table-wrap"><table>
              <thead><tr><th>Material</th><th>Min %</th><th>Max %</th></tr></thead>
              <tbody>
                {d.all.map((m) => (
                  <tr key={m.id}>
                    <td>{m.name}<input type="hidden" name="lim_material_id" value={m.id} /></td>
                    <td><input name="lim_min" inputMode="decimal" defaultValue={d.limits.get(m.id)?.min ?? ""} style={{ width: 80 }} /></td>
                    <td><input name="lim_max" inputMode="decimal" defaultValue={d.limits.get(m.id)?.max ?? ""} style={{ width: 80 }} /></td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            <button className="btn secondary" type="submit">Save requirements</button>
          </form>
        </div>
      ) : (
        !d.requirements.length && <p className="muted">No requirements set for this recipe yet. The owner sets them here.</p>
      )}
    </Shell>
  );
}
