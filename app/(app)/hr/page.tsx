import Link from "next/link";
import { redirect } from "next/navigation";
import { Flash, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { fmtDate , todayLocal } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { addLeaveType, checkIn, checkOut, decideLeave } from "./actions";

const time = (ts: string | null) => (ts ? new Date(ts).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" }) : "");

// HR overview for one branch: leave to decide, who is here today, leave types.
export default async function HrPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "hr"] });
  if (c.me.branch.hr_enabled === false) redirect("/");
  const { me } = c;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const today = todayLocal();
  const [{ data: staff }, { data: pending }, { data: onLeave }, { data: att }, { data: types }, { data: shifts }] = await Promise.all([
    sb.from("staff").select("id, staff_no, full_name, title").eq("branch_id", me.branch.id).eq("is_active", true).order("staff_no"),
    sb.from("leave_requests").select("id, staff_id, from_date, to_date, days, reason, leave_types(name)").eq("branch_id", me.branch.id).eq("status", "requested").order("from_date"),
    sb.from("leave_requests").select("staff_id, to_date, leave_types(name)").eq("branch_id", me.branch.id).eq("status", "approved").lte("from_date", today).gte("to_date", today),
    sb.from("attendance").select("*").eq("branch_id", me.branch.id).eq("date", today),
    sb.from("leave_types").select("*").eq("branch_id", me.branch.id).order("name"),
    sb.from("shifts").select("staff_id, starts_at, ends_at").eq("branch_id", me.branch.id).eq("date", today),
  ]);
  const name = new Map((staff ?? []).map((s) => [s.id, `${s.full_name}`]));
  const attBy = new Map((att ?? []).map((a) => [a.staff_id, a]));
  const leaveBy = new Map((onLeave ?? []).map((l) => [l.staff_id, l]));
  const shiftBy = new Map((shifts ?? []).map((s) => [s.staff_id, s]));
  const present = (att ?? []).filter((a) => a.status === "present" || a.status === "late").length;
  return (
    <Shell ctx={c} title={`Staff and HR · ${me.branch.name}`} back="/">
      <Flash sp={sp} />
      <div className="kpis">
        <div className="kpi"><small>People</small><b>{staff?.length ?? 0}</b></div>
        <div className="kpi"><small>Here today</small><b>{present}</b></div>
        <div className="kpi"><small>On leave today</small><b>{onLeave?.length ?? 0}</b></div>
        <div className="kpi"><small>Leave to decide</small><b>{pending?.length ?? 0}</b></div>
      </div>
      <div className="row">
        <Link className="btn secondary" href="/hr/shifts">Shift plan</Link>
        <Link className="btn secondary" href="/hr/pay">Pay</Link>
        <Link className="btn secondary" href="/staff">Staff register</Link>
      </div>

      <h2>Leave to decide</h2>
      <div className="card">
        {pending?.length ? pending.map((r) => (
          <div key={r.id} className="row" style={{ borderBottom: "1px solid #eee", padding: "6px 0", justifyContent: "space-between" }}>
            <div><b>{name.get(r.staff_id)}</b> · {(r.leave_types as unknown as { name: string } | null)?.name} · {fmtDate(r.from_date)}{r.to_date !== r.from_date ? ` – ${fmtDate(r.to_date)}` : ""} ({Number(r.days)} days)
              {r.reason ? <div className="muted small">{r.reason}</div> : null}</div>
            <form action={decideLeave} className="row">
              <input type="hidden" name="id" value={r.id} />
              <input name="note" placeholder="Note (optional)" style={{ maxWidth: 160 }} />
              <button className="btn small" name="approve" value="1" type="submit">Approve</button>
              <button className="btn secondary small" name="approve" value="0" type="submit">Decline</button>
            </form>
          </div>
        )) : <p className="muted">Nothing waiting.</p>}
      </div>

      <h2>Today, {fmtDate(today)}</h2>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>Person</th><th>Shift</th><th>Status</th><th>In / out</th><th></th></tr></thead>
          <tbody>
            {(staff ?? []).map((s) => {
              const a = attBy.get(s.id), l = leaveBy.get(s.id), sh = shiftBy.get(s.id);
              return (
                <tr key={s.id}>
                  <td><a href={`/hr/staff/${s.id}`}>{s.full_name}</a><div className="muted small">{s.staff_no}{s.title ? ` · ${s.title}` : ""}</div></td>
                  <td>{sh ? `${sh.starts_at.slice(0, 5)}–${sh.ends_at.slice(0, 5)}` : ""}</td>
                  <td>{l ? <span className="badge">leave</span> : a ? <span className={`badge ${a.status === "present" ? "ok" : "warn"}`}>{a.status}</span> : <span className="muted">not marked</span>}</td>
                  <td>{time(a?.checked_in_at ?? null)}{a?.checked_out_at ? ` – ${time(a.checked_out_at)}` : ""}</td>
                  <td>
                    {!a && !l && (
                      <div className="row">
                        {(["present", "late", "absent"] as const).map((st) => (
                          <form action={checkIn} key={st}>
                            <input type="hidden" name="staff_id" value={s.id} /><input type="hidden" name="status" value={st} /><input type="hidden" name="back" value="/hr" />
                            <button className={`btn small ${st === "present" ? "" : "secondary"}`} type="submit">{st}</button>
                          </form>
                        ))}
                      </div>
                    )}
                    {a?.checked_in_at && !a.checked_out_at && a.status !== "absent" && (
                      <form action={checkOut}><input type="hidden" name="staff_id" value={s.id} /><input type="hidden" name="back" value="/hr" />
                        <button className="btn secondary small" type="submit">Check out</button></form>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <h2>Leave types</h2>
      <div className="card">
        <ul className="plain">{(types ?? []).map((x) => <li key={x.id}><b>{x.name}</b> · {Number(x.days_per_year)} days a year · {x.is_paid ? "paid" : "unpaid"}</li>)}</ul>
        <form action={addLeaveType} className="row" style={{ marginTop: 8 }}>
          <input name="name" placeholder="New type, e.g. Sick leave" required />
          <input name="days" type="number" step="0.5" min="0" placeholder="Days a year" style={{ maxWidth: 120 }} />
          <label className="row"><input type="checkbox" name="is_paid" defaultChecked /> Paid</label>
          <button className="btn secondary small" type="submit">Add</button>
        </form>
      </div>
    </Shell>
  );
}
