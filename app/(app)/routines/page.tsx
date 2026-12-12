import Link from "next/link";
import { Flash, Shell } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { DEPARTMENTS, deptLabel } from "@/lib/log-departments";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { addRoutine, addStarterRoutines, stopRoutine, tickRoutine } from "./actions";

type Task = { id: string; department: string; title: string; shift: string | null };
type Check = { task_id: string; note: string | null; problem: boolean; done_at: string; staff_id: string; staff?: { staff_no: string; full_name: string } };

/** Daily routines per department: each one is ticked once a day with the doer's staff number. */
export default async function RoutinesPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr", "mechanic"] });
  const { me } = c;
  const sp = await searchParams;
  const dept = one(sp.dept) || "all";
  const manager = ["owner", "storekeeper", "hr"].includes(me.role);
  const sb = await supabaseServer();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" });
  const [{ data: tasks }, { data: checks }, { data: myStaff }] = await Promise.all([
    sb.from("routine_tasks").select("id, department, title, shift").eq("branch_id", me.branch.id).eq("is_active", true)
      .order("department").order("sort").order("created_at"),
    sb.from("routine_checks").select("task_id, note, problem, done_at, staff_id").eq("branch_id", me.branch.id).eq("day", today),
    me.staff_id ? sb.from("staff_names").select("staff_no").eq("id", me.staff_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const all = (tasks ?? []) as Task[];
  const ids = [...new Set((checks ?? []).map((k) => k.staff_id))];
  const { data: names } = ids.length ? await sb.from("staff_names").select("id, staff_no, full_name").in("id", ids) : { data: [] };
  const nameOf = new Map((names ?? []).map((n) => [n.id, n]));
  const doneMap = new Map(((checks ?? []) as Check[]).map((k) => [k.task_id, { ...k, staff: nameOf.get(k.staff_id) }]));
  const shown = dept === "all" ? all : all.filter((x) => x.department === dept);
  const depts = [...new Set(all.map((x) => x.department))];
  const doneN = all.filter((x) => doneMap.has(x.id)).length;
  const problems = [...doneMap.values()].filter((k) => k.problem).length;
  const pct = all.length ? Math.round((doneN / all.length) * 100) : 0;
  const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" });
  const myNo = (myStaff as { staff_no?: string } | null)?.staff_no ?? "";

  return (
    <Shell ctx={c} title="Daily routines" back="/">
      <Flash sp={sp} />
      <div className="kpi5">
        <div className="k"><span className="k-label">Done today</span><b>{doneN} / {all.length}</b>
          <div className="bar"><span style={{ width: `${pct}%`, background: "var(--green)" }} /></div></div>
        <div className="k"><span className="k-label">Still to do</span><b>{all.length - doneN}</b><small>{me.branch.name}</small></div>
        <div className="k"><span className="k-label">Problems found</span><b>{problems}</b><small>Also in the logbook</small></div>
      </div>

      {depts.length > 1 && (
        <div className="shop-chips" style={{ marginBottom: 12 }}>
          <Link className={`chip ${dept === "all" ? "on" : ""}`} href="/routines">All</Link>
          {depts.map((d) => {
            const n = all.filter((x) => x.department === d);
            const ok = n.filter((x) => doneMap.has(x.id)).length;
            return <a key={d} className={`chip ${dept === d ? "on" : ""}`} href={`/routines?dept=${d}`}>{deptLabel(d)} {ok}/{n.length}</a>;
          })}
        </div>
      )}

      {all.length === 0 && (
        <div className="card">
          <h2>No daily routines yet</h2>
          <p className="muted">Routines are the checks that must happen every day, for example "zero the weighbridge" or "clean the mixer".
            Staff tick them with their staff number, and you see at once what is done.</p>
          {manager && <form action={addStarterRoutines}><button className="btn" type="submit">Add the usual {me.branch.kind === "mill" ? "feed mill" : "shop"} routines</button></form>}
        </div>
      )}

      {shown.map((x) => {
        const k = doneMap.get(x.id);
        return (
          <div key={x.id} className="card" style={{ borderLeft: `4px solid ${k ? (k.problem ? "#B91C1C" : "var(--green)") : "#d6ddd3"}` }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <div><span className="eyebrow">{deptLabel(x.department)}{x.shift ? ` · ${x.shift}` : ""}</span><br /><b>{x.title}</b></div>
              {k ? <span className={`badge ${k.problem ? "warn" : "ok"}`}>{k.problem ? "Problem" : "Done"} {time(k.done_at)}</span> : <span className="badge">To do</span>}
            </div>
            {k ? (
              <p className="small muted" style={{ marginTop: 6 }}>{k.staff?.full_name} ({k.staff?.staff_no}){k.note ? `: ${k.note}` : ""}</p>
            ) : (
              <form action={tickRoutine} className="row" style={{ marginTop: 8, flexWrap: "wrap" }}>
                <input type="hidden" name="task_id" value={x.id} />
                <input type="hidden" name="dept" value={dept === "all" ? "" : dept} />
                <input name="staff_no" defaultValue={myNo} placeholder="Staff no." required style={{ maxWidth: 120 }} autoCapitalize="characters" />
                <input name="note" placeholder="Note (optional)" style={{ flex: 1, minWidth: 140 }} />
                <label className="row small" style={{ gap: 4 }}><input type="checkbox" name="problem" /> Problem</label>
                <button className="btn small" type="submit">Done</button>
              </form>
            )}
            {manager && !k && (
              <form action={stopRoutine} style={{ marginTop: 6 }}>
                <input type="hidden" name="task_id" value={x.id} />
                <button className="btn secondary small" type="submit">Remove from the list</button>
              </form>
            )}
          </div>
        );
      })}

      {manager && (
        <form action={addRoutine} className="card">
          <p className="eyebrow">Managers</p>
          <h2>Add a daily routine</h2>
          <div className="form-grid">
            <div className="field"><label>Department</label>
              <select name="department" required defaultValue={dept !== "all" ? dept : ""}>
                <option value="" disabled>Choose department</option>
                {DEPARTMENTS.filter((d) => d.write).map((d) => <option key={d.v} value={d.v}>{d.l}</option>)}
              </select></div>
            <div className="field"><label>What must be done every day</label><input name="title" required maxLength={160} placeholder="Clean the pellet mill die" /></div>
            <div className="field"><label>When</label>
              <select name="shift" defaultValue=""><option value="">Any time</option><option value="morning">Morning</option><option value="day">Day</option><option value="evening">Evening</option><option value="night">Night</option></select></div>
          </div>
          <button className="btn" type="submit">Add</button>
        </form>
      )}
    </Shell>
  );
}
