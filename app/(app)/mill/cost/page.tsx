import Link from "next/link";
import { Flash, Money, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { fmtDate } from "@/lib/format";
import { millCtx } from "@/lib/mill";
import { loadCost } from "@/lib/mill-plan-data";
import { supabaseServer } from "@/lib/supabase/server";
import { saveMillPlanSettings, saveProductMarginAlert, saveRawPriceOverride } from "../plan-actions";

export default async function MillCostPage({ searchParams }: { searchParams: SP }) {
  const c = await millCtx(["owner"], "mill");
  const { me, t } = c;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const { rows, rawPrices, settings } = await loadCost(sb, me.branch);
  const owner = me.role === "owner";
  const cur = me.branch.currency;
  const alerts = rows.filter((r) => r.alert);
  return (
    <Shell ctx={c} title={t("mill.cost_title")} back="/">
      <Flash sp={sp} />
      <p className="muted">Raw material cost of one bag today: the recipe in kg per tonne × the bag size × the latest price per kg (last accepted delivery, or the price you typed below). Compared with the sales price of this mill in {cur}. Milling, power, bags and wages are not included.</p>
      <div className="kpis">
        <div className="kpi"><small>Products</small><b>{rows.length}</b></div>
        <div className="kpi"><small>Under the margin alert</small><b>{alerts.length}</b></div>
        <div className="kpi"><small>Margin alert</small><b>{settings.marginPct}%</b></div>
      </div>
      {alerts.map((r) => (
        <div key={r.productId} className="notice warn">⚠ {r.name}: margin {r.margin!.pct}% is below {r.thresholdPct}%.</div>
      ))}
      <div className="card table-wrap">
        <table>
          <thead><tr><th>Product</th><th className="right">Cost / bag</th><th className="right">Sales price</th><th className="right">Margin</th><th className="right">Alert below</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.productId}>
                <td>{r.name}<div className="muted small">{r.recipeVersion ? `recipe v${r.recipeVersion}` : "no recipe"}{r.recipeVersion && r.totalKgPerTonne !== 1000 ? ` · adds up to ${r.totalKgPerTonne} kg per tonne` : ""}</div></td>
                <td className="right">{r.costMinor !== null ? <Money minor={r.costMinor} currency={cur} />
                  : <span className="muted small">{r.missing.length ? `no price: ${r.missing.join(", ")}` : "—"}</span>}</td>
                <td className="right">{r.priceMinor !== null ? <Money minor={r.priceMinor} currency={cur} /> : <span className="muted small">no price</span>}</td>
                <td className="right">{r.margin ? <span className={`badge ${r.alert ? "warn" : "ok"}`}>{r.margin.pct}% · <Money minor={r.margin.marginMinor} currency={cur} /></span> : "—"}</td>
                <td className="right">
                  {owner ? (
                    <form action={saveProductMarginAlert} className="row" style={{ justifyContent: "flex-end" }}>
                      <input type="hidden" name="product_id" value={r.productId} />
                      <input name="margin_alert_pct" inputMode="numeric" defaultValue={r.ownThreshold ?? ""} placeholder={`${settings.marginPct}`} style={{ width: 60 }} aria-label={`Margin alert for ${r.name}`} />
                      <button className="btn small secondary" type="submit">Set</button>
                    </form>
                  ) : `${r.thresholdPct}%`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="muted">No recipes or sales prices yet. Add a recipe in <Link href="/mill/recipes">Recipes</Link> and a price in <Link href="/products">Products</Link>.</p>}
      </div>

      <h2>Raw material prices per kg</h2>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>Material</th><th className="right">Price / kg</th><th>From</th>{owner && <th>Your price</th>}</tr></thead>
          <tbody>
            {rawPrices.map((p) => (
              <tr key={p.materialId}>
                <td>{p.name}{!p.used && <div className="muted small">not in a recipe</div>}</td>
                <td className="right">{p.priceMinor !== null ? <Money minor={p.priceMinor} currency={cur} /> : <span className="badge warn">none</span>}</td>
                <td className="small muted">{p.source === "override" ? "typed by the owner" : p.source === "intake" ? "last delivery" : "—"}{p.pricedOn ? `, ${fmtDate(p.pricedOn)}` : ""}</td>
                {owner && (
                  <td><form action={saveRawPriceOverride} className="row">
                    <input type="hidden" name="material_id" value={p.materialId} />
                    <input name="price" inputMode="decimal" placeholder="42.50" style={{ width: 90 }} aria-label={`Price per kg for ${p.name}`} />
                    <button className="btn small secondary" type="submit">Set</button>
                  </form></td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {owner && <p className="muted small">Leave the box empty and press Set to go back to the last delivery price.</p>}
      </div>

      {owner && (
        <div className="card">
          <h2>Margin alert for the mill</h2>
          <form action={saveMillPlanSettings} className="row">
            <input type="hidden" name="back" value="/mill/cost" />
            <div className="field"><label>Warn when the margin is below (%)</label><input name="margin_alert_pct" inputMode="numeric" defaultValue={settings.marginPct} style={{ width: 90 }} /></div>
            <button className="btn" type="submit">Save</button>
          </form>
          <p className="muted small">A product with its own number in the table above uses that number instead.</p>
        </div>
      )}
    </Shell>
  );
}
