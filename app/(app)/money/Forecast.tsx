import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { Money } from "@/components/Shell";
import { fmtDate, todayLocal } from "@/lib/format";
import { toMinor } from "@/lib/money";
import { weeklyAverage, withRunning, type ForecastRow } from "@/lib/forecast";
import type { Me } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { addPlannedExpense, cancelPlannedExpense } from "./actions";

const addDays = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Owner / accountant with reports: money expected in and out over the next 8 weeks, per branch currency. */
export async function Forecast({ me, start, late }: { me: Me; start: string; late: boolean }) {
  const sb = await supabaseServer();
  const b = me.branch.id;
  const today = todayLocal();
  const [{ data: rows, error }, { data: planned }, { data: days }] = await Promise.all([
    sb.rpc("cash_forecast", { p_branch: b, p_weeks: 8 }),
    sb.from("planned_expenses").select("*").eq("branch_id", b).is("cancelled_at", null).order("due_on"),
    sb.from("expenses_by_day").select("total_minor").eq("branch_id", b).gte("day", addDays(today, -56)).lt("day", today),
  ]);
  if (error) return <div className="notice warn">The forecast could not be loaded: {error.message}</div>;
  const cur = me.branch.currency;
  const startMinor = toMinor(start) ?? 0;
  const lines = withRunning((rows ?? []) as ForecastRow[], startMinor, late);
  const avg = weeklyAverage(days ?? []);
  const owner = me.role === "owner";
  return (
    <>
      <div className="card">
        <h2>Cash forecast · next 8 weeks ({cur})</h2>
        <p className="small muted">Money in = what is still open on invoices, on their due date. Money out = planned expenses below.
          Real expenses you have not planned are not in it: compare with the average line.</p>
        <form className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "end" }}>
          <input type="hidden" name="tab" value="forecast" />
          <div className="field" style={{ marginBottom: 0 }}><label>Cash you have now ({cur})</label>
            <input name="start" inputMode="decimal" defaultValue={start} placeholder="0.00" style={{ maxWidth: 140 }} /></div>
          <label className="small row" style={{ gap: 4 }}><input type="checkbox" name="late" value="1" defaultChecked={late} /> Count late money</label>
          <input type="hidden" name="set" value="1" />
          <button className="btn small secondary" type="submit">Update</button>
        </form>
      </div>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>Week</th><th className="right">Money in</th><th className="right">Money out</th><th className="right">Net</th><th className="right">Running total</th></tr></thead>
          <tbody>
            {lines.map((r) => (
              <tr key={r.bucket} style={r.counted ? undefined : { opacity: 0.6 }}>
                <td className="nowrap">{r.bucket === 0
                  ? <><span className="badge bad">Late</span><div className="small muted">due before today{r.counted ? "" : " · not counted"}</div></>
                  : <>{fmtDate(r.starts_on)} – {fmtDate(r.ends_on)}<div className="small muted">week {r.bucket}</div></>}</td>
                <td className="right"><Money minor={r.in} currency={cur} />{r.invoices > 0 && <div className="small muted">{r.invoices} invoice{r.invoices === 1 ? "" : "s"}</div>}</td>
                <td className="right"><Money minor={r.out} currency={cur} />{r.planned > 0 && <div className="small muted">{r.planned} planned</div>}</td>
                <td className="right"><Money minor={r.net} currency={cur} /></td>
                <td className="right">{r.running < 0 ? <span className="badge bad"><Money minor={r.running} currency={cur} /></span> : <b><Money minor={r.running} currency={cur} /></b>}</td>
              </tr>
            ))}
            <tr className="muted">
              <td colSpan={2} className="small">Reference only: average real expenses per week, last 8 weeks (not counted above)</td>
              <td className="right small"><Money minor={avg} currency={cur} /></td><td colSpan={2}></td>
            </tr>
          </tbody>
        </table>
        <p className="small muted" style={{ marginTop: 8 }}>Late money: invoices past their due date. Chase them in <Link href="/crm?tab=call">Whom to call</Link>.</p>
      </div>
      <div className="card">
        <h2>Planned expenses</h2>
        {owner && (
          <form action={addPlannedExpense} className="form-grid">
            <div className="field"><label>Date</label><input type="date" name="due_on" defaultValue={today} required /></div>
            <div className="field"><label>Amount ({cur})</label><input name="amount" inputMode="decimal" required /></div>
            <div className="field"><label>What for</label><input name="note" required maxLength={200} placeholder="Rent, truck to Ngong, salaries…" /></div>
            <SubmitButton className="btn accent">Add to plan</SubmitButton>
          </form>
        )}
        {(planned ?? []).length === 0 ? <p className="small muted">Nothing planned yet.</p> : (
          <table className="small" style={{ marginTop: 10 }}><tbody>
            {(planned ?? []).map((p) => (
              <tr key={p.id}>
                <td className="nowrap">{fmtDate(p.due_on)}{p.due_on < today && <> <span className="badge warn">date passed</span></>}</td>
                <td>{p.note}</td>
                <td className="right"><Money minor={p.amount_minor} currency={p.currency} /></td>
                {owner && <td><form action={cancelPlannedExpense}><input type="hidden" name="id" value={p.id} />
                  <button className="btn small secondary" type="submit">{p.due_on < today ? "Paid / remove" : "Remove"}</button></form></td>}
              </tr>
            ))}
          </tbody></table>
        )}
        <p className="small muted" style={{ marginTop: 8 }}>When a planned expense is paid, record it under Expenses and remove it here.</p>
      </div>
    </>
  );
}
