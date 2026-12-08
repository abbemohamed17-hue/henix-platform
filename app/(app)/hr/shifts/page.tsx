import { redirect } from "next/navigation";
import { Flash, Shell } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { addShift, removeShift } from "../actions";

const iso = (d: Date) => d.toISOString().slice(0, 10);
const monday = (s: string) => {
  const d = new Date((s || iso(new Date())) + "T00:00:00Z");
  if (isNaN(d.getTime())) return monday("");
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d;
};
const DAY = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

// Weekly shift plan: people down the side, days across.
export default async function ShiftsPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "hr"] });
  const { me } = c;
  if (me.branch.hr_enabled === false) redirect("/");
  const sp = await searchParams;
  const start = monday(one(sp.week));
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(start); d.setUTCDate(d.getUTCDate() + i); return iso(d); });
  const prev = new Date(start); prev.setUTCDate(prev.getUTCDate() - 7);
  const next = new Date(start); next.setUTCDate(next.getUTCDate() + 7);
  const sb = await supabaseServer();
  const [{ data: staff }, { data: shifts }, { data: leave }] = await Promise.all([
    sb.from("staff").select("id, staff_no, full_name").eq("branch_id", me.branch.id).eq("is_active", true).order("staff_no"),
    sb.from("shifts").select("id, staff_id, date, starts_at, ends_at, note").eq("branch_id", me.branch.id).gte("date", days[0]).lte("date", days[6]).order("starts_at"),
    sb.from("leave_requests").select("staff_id, from_date, to_date").eq("branch_id", me.branch.id).eq("status", "approved").lte("from_date", days[6]).gte("to_date", days[0]),
  ]);
  const here = `/hr/shifts?week=${days[0]}`;
  const cell = (staffId: string, day: string) => (shifts ?? []).filter((s) => s.staff_id === staffId && s.date === day);
  const onLeave = (staffId: string, day: string) => (leave ?? []).some((l) => l.staff_id === staffId && l.from_date <= day && l.to_date >= day);
  return (
    <Shell ctx={c} title="Shift plan" back="/hr">
      <Flash sp={sp} />
      <div className="row" style={{ justifyContent: "space-between" }}>
        <a className="btn secondary small" href={`/hr/shifts?week=${iso(prev)}`}>← Week before</a>
        <b>{days[0]} – {days[6]}</b>
        <a className="btn secondary small" href={`/hr/shifts?week=${iso(next)}`}>Next week →</a>
      </div>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>Person</th>{days.map((d, i) => <th key={d}>{DAY[i]} {d.slice(8)}</th>)}</tr></thead>
          <tbody>
            {(staff ?? []).map((s) => (
              <tr key={s.id}>
                <td>{s.full_name}</td>
                {days.map((d) => (
                  <td key={d} style={{ minWidth: 90 }}>
                    {onLeave(s.id, d) && <span className="badge">leave</span>}
                    {cell(s.id, d).map((x) => (
                      <form action={removeShift} key={x.id} className="row" style={{ gap: 2 }}>
                        <input type="hidden" name="id" value={x.id} /><input type="hidden" name="back" value={here} />
                        <span className="small">{x.starts_at.slice(0, 5)}–{x.ends_at.slice(0, 5)}</span>
                        <button className="btn secondary small" type="submit" title="Remove" style={{ padding: "0 6px" }}>×</button>
                      </form>
                    ))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>Plan shifts</h2>
      <form action={addShift} className="card">
        <input type="hidden" name="back" value={here} />
        <label>People</label>
        <div className="row" style={{ flexWrap: "wrap" }}>
          {(staff ?? []).map((s) => <label key={s.id} className="row" style={{ gap: 4 }}><input type="checkbox" name="staff_id" value={s.id} /> {s.full_name}</label>)}
        </div>
        <div className="grid2">
          <div><label>First day</label><input type="date" name="date" defaultValue={days[0]} required /></div>
          <div><label>Number of days</label><input type="number" name="days" min="1" max="14" defaultValue="6" /></div>
          <div><label>Starts</label><input type="time" name="starts_at" defaultValue="07:00" required /></div>
          <div><label>Ends</label><input type="time" name="ends_at" defaultValue="16:00" required /></div>
          <div><label>Note</label><input name="note" placeholder="e.g. Night shift, loading" /></div>
          <label className="row" style={{ alignSelf: "flex-end" }}><input type="checkbox" name="skip_friday" defaultChecked /> Skip Fridays</label>
        </div>
        <button className="btn" type="submit">Add shifts</button>
      </form>
    </Shell>
  );
}
