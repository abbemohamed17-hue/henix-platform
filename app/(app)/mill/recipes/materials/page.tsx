import { Flash, Money, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { NUTRIENTS } from "@/lib/lcf";
import { latestIntakePrices, MATERIAL_COLS, nutrientsOf, type Material } from "@/lib/lcf-data";
import { kg, label, millCtx } from "@/lib/mill";
import { supabaseServer } from "@/lib/supabase/server";
import { saveMaterialData } from "../actions";

const minorToText = (v: number | null | undefined) => (v === null || v === undefined ? "" : (v / 100).toFixed(2));

export default async function MaterialNutrientsPage({ searchParams }: { searchParams: SP }) {
  const c = await millCtx(["owner", "storekeeper", "production_operator"]);
  const { me } = c;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const [{ data: materials }, { data: costs }, intake, { data: stock }] = await Promise.all([
    sb.from("materials").select(MATERIAL_COLS).eq("is_active", true).order("name"),
    sb.from("material_costs").select("material_id, price_per_kg_minor, updated_at").eq("branch_id", me.branch.id),
    latestIntakePrices(sb, me.branch.id),
    sb.from("raw_stock").select("material_id, kg").eq("branch_id", me.branch.id),
  ]);
  const price = new Map((costs ?? []).map((x) => [x.material_id as string, Number(x.price_per_kg_minor)]));
  const kgOf = new Map((stock ?? []).map((x) => [x.material_id as string, Number(x.kg)]));
  const isOwner = me.role === "owner";
  const cur = me.branch.currency;
  return (
    <Shell ctx={c} title="Nutrients and prices" back="/mill/recipes">
      <Flash sp={sp} />
      <p className="muted">
        What each raw material brings per kg (as fed), and what it costs now. The cheapest-mix suggestion uses these.
        An empty value counts as 0. The price per kg is today&apos;s price in {cur}; the last intake price is shown as a hint.
        Without a set price the last intake price is used.
      </p>
      <div className="grid2">
        {((materials ?? []) as unknown as Material[]).map((m) => {
          const n = nutrientsOf(m);
          const p = price.get(m.id);
          const last = intake.get(m.id);
          return (
            <div className="card" key={m.id} id={`m-${m.id}`}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <b>{m.name}</b>
                <span className="badge">{label(m.kind)} · {kg(kgOf.get(m.id) ?? 0)}</span>
              </div>
              {isOwner ? (
                <form action={saveMaterialData}>
                  <input type="hidden" name="material_id" value={m.id} />
                  <div className="form-grid">
                    <div className="field">
                      <label>Price per kg ({cur})</label>
                      <input name="price" inputMode="decimal" defaultValue={minorToText(p)} placeholder={last !== undefined ? minorToText(last) : ""} />
                      <small className="muted">{last !== undefined ? <>Last intake: <Money minor={last} currency={cur} /></> : "No intake yet"}</small>
                    </div>
                    {NUTRIENTS.map((x) => (
                      <div className="field" key={x.key}>
                        <label>{x.label} ({x.unit})</label>
                        <input name={x.key} inputMode="decimal" defaultValue={n[x.key] ?? ""} />
                      </div>
                    ))}
                  </div>
                  <button className="btn small" type="submit">Save</button>
                </form>
              ) : (
                <table><tbody>
                  <tr><td>Price per kg</td><td className="right">
                    {p !== undefined ? <Money minor={p} currency={cur} /> : last !== undefined ? <><Money minor={last} currency={cur} /> <span className="badge">last intake</span></> : "—"}
                  </td></tr>
                  {NUTRIENTS.map((x) => (
                    <tr key={x.key}><td>{x.label}</td><td className="right">{n[x.key] === null ? "—" : `${n[x.key]} ${x.unit}`}</td></tr>
                  ))}
                </tbody></table>
              )}
            </div>
          );
        })}
      </div>
      {!materials?.length && <p className="muted">No raw materials yet. Add them on the Raw store screen.</p>}
    </Shell>
  );
}
