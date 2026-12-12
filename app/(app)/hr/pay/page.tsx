import { SubmitButton } from "@/components/SubmitButton";
import { RequestKey } from "@/components/RequestKey";
import { redirect } from "next/navigation";
import { Flash, Money, Shell } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { fmtDate , todayLocal } from "@/lib/format";
import { formatMinor } from "@/lib/money";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { recordPay } from "../actions";

const monthRange = (m: string) => {
  const ok = /^\d{4}-\d{2}$/.test(m) ? m : new Date().toISOString().slice(0, 7);
  const [y, mo] = ok.split("-").map(Number);
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { month: ok, from: `${ok}-01`, to: `${ok}-${String(last).padStart(2, "0")}` };
};

// Pay records: what was paid to whom, per month. HR records; the accountant with the payroll tick reads and exports.
export default async function PayPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "hr"], perm: "payroll" });
  if (c.me.branch.hr_enabled === false) redirect("/");
  const { me } = c;
  const sp = await searchParams;
  const { month, from, to } = monthRange(one(sp.month));
  const isHr = me.role === "owner" || me.role === "hr";
  const sb = await supabaseServer();
  const [{ data: pay }, { data: names }, { data: salaries }] = await Promise.all([
    sb.from("salary_payments").select("*").eq("branch_id", me.branch.id).gte("paid_on", from).lte("paid_on", to).order("paid_on", { ascending: false }),
    sb.from("staff_names").select("id, staff_no, full_name").eq("branch_id", me.branch.id).order("staff_no"),
    isHr ? sb.from("current_salaries").select("staff_id, amount_minor, currency, period").eq("branch_id", me.branch.id) : Promise.resolve({ data: [] as { staff_id: string; amount_minor: number; currency: string; period: string }[] }),
  ]);
  const name = new Map((names ?? []).map((n) => [n.id, `${n.staff_no} · ${n.full_name}`]));
  const sal = new Map((salaries ?? []).map((s) => [s.staff_id, s]));
  const paid = new Set((pay ?? []).map((p) => p.staff_id));
  const sum = (k: "gross_minor" | "deductions_minor" | "net_minor") => (pay ?? []).reduce((a, p) => a + Number(p[k]), 0);
  const cur = me.branch.currency;
  const unpaid = isHr ? (names ?? []).filter((n) => sal.has(n.id) && !paid.has(n.id)) : [];
  return (
    <Shell ctx={c} title="Pay" back={isHr ? "/hr" : "/"}>
      <Flash sp={sp} />
      <form className="row">
        <input type="month" name="month" defaultValue={month} />
        <button className="btn secondary small" type="submit">Show</button>
        <a className="btn secondary small" href={`/hr/pay/export?month=${month}`}>Excel for the accountant</a>
      </form>
      <div className="kpis">
        <div className="kpi"><small>Gross {month}</small><b><Money minor={sum("gross_minor")} currency={cur} /></b></div>
        <div className="kpi"><small>Deductions</small><b><Money minor={sum("deductions_minor")} currency={cur} /></b></div>
        <div className="kpi"><small>Net paid</small><b><Money minor={sum("net_minor")} currency={cur} /></b></div>
        <div className="kpi"><small>Payslips</small><b>{pay?.length ?? 0}</b></div>
      </div>

      <div className="card table-wrap">
        <table>
          <thead><tr><th>No.</th><th>Person</th><th>Period</th><th>Paid</th><th>How</th><th className="right">Gross</th><th className="right">Deductions</th><th className="right">Net</th><th></th></tr></thead>
          <tbody>
            {(pay ?? []).map((p) => (
              <tr key={p.id}>
                <td>{p.number}</td><td>{name.get(p.staff_id)}</td>
                <td>{fmtDate(p.period_from)} – {fmtDate(p.period_to)}</td><td>{fmtDate(p.paid_on)}</td><td>{p.method}</td>
                <td className="right"><Money minor={p.gross_minor} currency={p.currency} /></td>
                <td className="right"><Money minor={p.deductions_minor} currency={p.currency} /></td>
                <td className="right"><b><Money minor={p.net_minor} currency={p.currency} /></b></td>
                <td><a className="btn secondary small" href={`/api/payslip/${p.id}`} target="_blank">PDF</a></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!pay?.length && <p className="muted">No pay recorded in {month}.</p>}
      </div>

      {isHr && (
        <>
          {!!unpaid.length && (
            <>
              <h2>Not paid yet in {month}</h2>
              <div className="card"><ul className="plain">{unpaid.map((n) => {
                const s = sal.get(n.id)!;
                return <li key={n.id}><a href={`/hr/staff/${n.id}`}>{n.staff_no} · {n.full_name}</a> · agreed {formatMinor(s.amount_minor, s.currency)} a {s.period}</li>;
              })}</ul></div>
            </>
          )}
          <h2>Record a payment</h2>
          <form action={recordPay} className="card grid2">
            <RequestKey />
            <input type="hidden" name="back" value={`/hr/pay?month=${month}`} />
            <div><label>Person</label><select name="staff_id" required>
              {(names ?? []).map((n) => {
                const s = sal.get(n.id);
                return <option key={n.id} value={n.id}>{n.staff_no} · {n.full_name}{s ? ` (agreed ${formatMinor(s.amount_minor, s.currency)})` : ""}</option>;
              })}
            </select></div>
            <div><label>Paid on</label><input type="date" name="paid_on" defaultValue={todayLocal()} /></div>
            <div><label>Period from</label><input type="date" name="from" defaultValue={from} required /></div>
            <div><label>Period to</label><input type="date" name="to" defaultValue={to} required /></div>
            <div><label>Gross ({cur})</label><input name="gross" inputMode="decimal" required /></div>
            <div><label>Deductions ({cur})</label><input name="deductions" inputMode="decimal" defaultValue="0" /></div>
            <div><label>How paid</label><select name="method"><option value="cash">Cash</option><option value="mobile_money">Mobile money</option><option value="bank">Bank</option></select></div>
            <div><label>Note</label><input name="note" placeholder="e.g. advance taken off" /></div>
            <SubmitButton className="btn">Record payment</SubmitButton>
          </form>
          <p className="muted small">A recorded payment cannot be changed or deleted, so check the numbers before you press the button.</p>
        </>
      )}
    </Shell>
  );
}
