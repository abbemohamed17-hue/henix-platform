import { Flash, Money, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { fmtDate } from "@/lib/format";
import { kg, millCtx } from "@/lib/mill";
import { loadBuy, USAGE_DAYS } from "@/lib/mill-plan-data";
import { supabaseServer } from "@/lib/supabase/server";
import { saveMillPlanSettings } from "../plan-actions";

export default async function MillBuyPage({ searchParams }: { searchParams: SP }) {
  const c = await millCtx(["owner", "storekeeper"], "mill");
  const { me, t } = c;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const { rows, settings } = await loadBuy(sb, me.branch);
  const cur = me.branch.currency;
  const buy = rows.filter((r) => r.suggestKg > 0);
  return (
    <Shell ctx={c} title={t("mill.buy_title")} back="/">
      <Flash sp={sp} />
      <p className="muted">Use per day = what production took from the store in the last {USAGE_DAYS} days ÷ {USAGE_DAYS}. Buy = enough for {settings.coverDays} days minus what is in store. Cheapest = the lowest price per kg of a supplier in the last 180 days (delivery or price list).</p>
      <div className="kpis">
        <div className="kpi"><small>Materials to buy</small><b>{buy.length}</b></div>
        <div className="kpi"><small>Under 7 days left</small><b>{rows.filter((r) => r.daysLeft !== null && r.daysLeft < 7).length}</b></div>
        <div className="kpi"><small>Cover</small><b>{settings.coverDays} days</b></div>
      </div>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>Material</th><th className="right">In store</th><th className="right">Use / day</th><th className="right">Days left</th><th className="right">Buy</th><th>Cheapest supplier</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.materialId}>
                <td>{r.name}</td>
                <td className="right">{kg(r.onHandKg)}</td>
                <td className="right">{r.perDayKg ? kg(r.perDayKg) : <span className="muted small">not used</span>}</td>
                <td className="right">{r.daysLeft === null ? "—" : <span className={`badge ${r.daysLeft < 7 ? "warn" : "ok"}`}>{r.daysLeft}</span>}</td>
                <td className="right">{r.suggestKg > 0 ? <><b>{kg(r.suggestKg)}</b>{r.bagKg ? <div className="muted small">≈ {Math.ceil(r.suggestKg / r.bagKg).toLocaleString("en-US")} bags</div> : null}</> : "—"}</td>
                <td>{r.best ? (
                  <><b>{r.best.supplier}</b> · <Money minor={r.best.priceMinor} currency={cur} />/kg
                    <div className="muted small">{fmtDate(r.best.pricedOn)} · lead time {r.best.leadDays === null ? "unknown" : `about ${r.best.leadDays} day${r.best.leadDays === 1 ? "" : "s"}`}{r.offers > 1 ? ` · ${r.offers} suppliers` : ""}</div></>
                ) : <span className="muted small">no recent price</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="muted">No raw materials yet.</p>}
      </div>
      <p className="muted small">Lead time = usual days from a supplier&apos;s delivery notice to the truck at the gate. Prices in another currency are not converted and not shown.</p>
      {me.role === "owner" && (
        <div className="card">
          <h2>Days to cover</h2>
          <form action={saveMillPlanSettings} className="row">
            <input type="hidden" name="back" value="/mill/buy" />
            <div className="field"><label>Buy enough for (days)</label><input name="cover_days" inputMode="numeric" defaultValue={settings.coverDays} style={{ width: 90 }} /></div>
            <button className="btn" type="submit">Save</button>
          </form>
        </div>
      )}
    </Shell>
  );
}
