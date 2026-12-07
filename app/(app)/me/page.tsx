import { redirect } from "next/navigation";
import { Flash, Money, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { fmtDate } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { cancelLeave, checkIn, checkOut, requestLeave } from "../hr/actions";

const time = (ts: string | null) => (ts ? new Date(ts).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" }) : "–");

// "My page": every staff member's own leave, attendance, shifts and payslips.
export default async function MyPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr", "mechanic"] });
  if (c.me.branch.hr_enabled === false) redirect("/");
  const { me } = c;
  const sp = await searchParams;
  if (!me.staff_id) {
    return (
      <Shell ctx={c} title="My page" back="/">
        <p className="muted">Your login is not linked to a person in the staff register, so there is no leave, shift or pay record to show.</p>
      </Shell>
    );
  }
  const sb = await supabaseServer();
  const today = new Date().toISOString().slice(0, 10);
  const in14 = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
  const [{ data: balances }, { data: requests }, { data: types }, { data: att }, { data: shifts }, { data: pay }] = await Promise.all([
    sb.from("leave_balances").select("*").eq("staff_id", me.staff_id),
    sb.from("leave_requests").select("id, from_date, to_date, days, status, reason, decision_note, leave_types(name)").eq("staff_id", me.staff_id).order("from_date", { ascending: false }).limit(20),
    sb.from("leave_types").select("id, name").eq("branch_id", me.branch.id).eq("is_active", true).order("name"),
    sb.from("attendance").select("*").eq("staff_id", me.staff_id).eq("date", today).maybeSingle(),
    sb.from("shifts").select("id, date, starts_at, ends_at, note").eq("staff_id", me.staff_id).gte("date", today).lte("date", in14).order("date"),
    sb.from("salary_payments").select("id, number, period_from, period_to, net_minor, currency, paid_on").eq("staff_id", me.staff_id).order("paid_on", { ascending: false }).limit(12),
  ]);
  return (
    <Shell ctx={c} title="My page" back="/">
      <Flash sp={sp} />

      <div className="card">
        <h2>Today</h2>
        {!att?.checked_in_at ? (
          <form action={checkIn}><button className="btn accent" type="submit">Check in</button></form>
        ) : (
          <div className="row">
            <span className={`badge ${att.status === "late" ? "warn" : "ok"}`}>{att.status}</span>
            <span>In {time(att.checked_in_at)} · Out {time(att.checked_out_at)}</span>
            {!att.checked_out_at && <form action={checkOut}><button className="btn secondary small" type="submit">Check out</button></form>}
          </div>
        )}
      </div>

      <h2>My leave this year</h2>
      <div className="kpis">
        {(balances ?? []).map((b) => (
          <div className="kpi" key={b.leave_type_id}><small>{b.leave_type}</small><b>{Number(b.days_left)} days left</b>
            <small>{Number(b.days_taken)} taken{Number(b.days_pending) ? ` · ${Number(b.days_pending)} waiting` : ""}</small></div>
        ))}
      </div>
      <form action={requestLeave} className="card grid2">
        <div><label>Type</label><select name="leave_type_id" required>{(types ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
        <div><label>Reason (optional)</label><input name="reason" /></div>
        <div><label>From</label><input type="date" name="from" required min={today} /></div>
        <div><label>To</label><input type="date" name="to" min={today} /></div>
        <button className="btn" type="submit">Ask for leave</button>
      </form>
      {!!requests?.length && (
        <div className="card table-wrap">
          <table>
            <thead><tr><th>Type</th><th>Dates</th><th className="right">Days</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {requests.map((r) => (
                <tr key={r.id}>
                  <td>{(r.leave_types as unknown as { name: string } | null)?.name}</td>
                  <td>{fmtDate(r.from_date)}{r.to_date !== r.from_date ? ` – ${fmtDate(r.to_date)}` : ""}</td>
                  <td className="right">{Number(r.days)}</td>
                  <td><span className={`badge ${r.status === "approved" ? "ok" : r.status === "requested" ? "warn" : ""}`}>{r.status}</span>{r.decision_note ? <small className="muted"> {r.decision_note}</small> : null}</td>
                  <td>{r.status === "requested" && (
                    <form action={cancelLeave}><input type="hidden" name="id" value={r.id} /><button className="btn secondary small" type="submit">Cancel</button></form>
                  )}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2>My shifts, next two weeks</h2>
      <div className="card">
        {shifts?.length ? (
          <ul className="plain">{shifts.map((s) => <li key={s.id}><b>{fmtDate(s.date)}</b> {s.starts_at.slice(0, 5)}–{s.ends_at.slice(0, 5)}{s.note ? ` · ${s.note}` : ""}</li>)}</ul>
        ) : <p className="muted">No shifts planned.</p>}
      </div>

      <h2>My payslips</h2>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>No.</th><th>Period</th><th>Paid</th><th className="right">Net</th><th></th></tr></thead>
          <tbody>
            {(pay ?? []).map((p) => (
              <tr key={p.id}>
                <td>{p.number}</td><td>{fmtDate(p.period_from)} – {fmtDate(p.period_to)}</td><td>{fmtDate(p.paid_on)}</td>
                <td className="right"><Money minor={p.net_minor} currency={p.currency} /></td>
                <td><a className="btn secondary small" href={`/api/payslip/${p.id}`} target="_blank">PDF</a></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!pay?.length && <p className="muted">No payslips yet.</p>}
      </div>
    </Shell>
  );
}
