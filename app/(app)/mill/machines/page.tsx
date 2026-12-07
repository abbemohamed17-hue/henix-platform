import { Flash, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { fmtDate } from "@/lib/format";
import { millCtx } from "@/lib/mill";
import { supabaseServer } from "@/lib/supabase/server";
import { addMachine, reportFault } from "../actions";

const BADGE: Record<string, string> = { running: "ok", attention: "warn", down: "bad" };
const SEV: Record<string, string> = { high: "bad", medium: "warn", low: "" };

// Machines on the floor: status now, open faults, work and downtime. Anyone at the mill reports a fault here.
export default async function MachinesPage({ searchParams }: { searchParams: SP }) {
  const c = await millCtx(["owner", "storekeeper", "production_operator", "gate_clerk", "hr"], "mill");
  const { me } = c;
  const sp = await searchParams;
  const canPlan = ["owner", "storekeeper", "production_operator"].includes(me.role);
  const canReport = me.role !== "accountant";
  const sb = await supabaseServer();
  const today = new Date().toISOString().slice(0, 10);
  const [{ data: machines }, { data: faults }, { data: orders }] = await Promise.all([
    sb.from("machine_status").select("*").eq("branch_id", me.branch.id).eq("is_active", true).order("code"),
    sb.from("fault_reports").select("id, number, machine_id, description, severity, status, stops_machine, reported_at")
      .eq("branch_id", me.branch.id).neq("status", "closed").order("reported_at", { ascending: false }),
    sb.from("work_orders").select("id, number, machine_id, kind, description, due_on").eq("branch_id", me.branch.id).eq("status", "open").order("due_on"),
  ]);
  const ms = machines ?? [];
  const name = new Map(ms.map((m) => [m.id, `${m.code} ${m.name}`]));
  const count = (st: string) => ms.filter((m) => m.status === st).length;
  const serviceDue = ms.filter((m) => m.next_service_on && m.next_service_on <= new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10));
  return (
    <Shell ctx={c} title="Machines" back="/">
      <Flash sp={sp} />
      <div className="kpis">
        <div className="kpi"><small>Running</small><b>{count("running")} of {ms.length}</b></div>
        <div className="kpi"><small>Stopped now</small><b>{count("down")}</b></div>
        <div className="kpi"><small>Open faults</small><b>{faults?.length ?? 0}</b></div>
        <div className="kpi"><small>Downtime this month</small><b>{ms.reduce((a, m) => a + Number(m.down_hours_month), 0).toFixed(1)} h</b></div>
      </div>

      {canReport && (
        <form action={reportFault} className="card grid2">
          <h2 style={{ gridColumn: "1 / -1", margin: 0 }}>Report a fault</h2>
          <div><label>Machine</label><select name="machine_id" required>{ms.map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name}</option>)}</select></div>
          <div><label>How bad</label><select name="severity" defaultValue="medium"><option value="low">Low: can wait</option><option value="medium">Medium: fix this week</option><option value="high">High: fix now</option></select></div>
          <div style={{ gridColumn: "1 / -1" }}><label>What is wrong</label><input name="description" required placeholder="e.g. Strange noise from the gearbox" /></div>
          <label className="row"><input type="checkbox" name="stops" /> The machine has stopped</label>
          <button className="btn accent" type="submit">Report</button>
        </form>
      )}

      <div className="card table-wrap">
        <table>
          <thead><tr><th>Machine</th><th>Area</th><th>Status</th><th>Faults</th><th>Down this month</th><th>Next service</th></tr></thead>
          <tbody>
            {ms.map((m) => (
              <tr key={m.id}>
                <td><a href={`/mill/machines/${m.id}`}><b>{m.code}</b> {m.name}</a></td>
                <td>{m.area}</td>
                <td><span className={`badge ${BADGE[m.status]}`}>{m.status === "attention" ? "work open" : m.status === "down" ? "stopped" : "running"}</span></td>
                <td>{Number(m.open_faults) || ""}</td>
                <td>{Number(m.down_hours_month) ? `${m.down_hours_month} h` : ""}</td>
                <td>{m.next_service_on ? <span className={m.next_service_on < today ? "badge warn" : ""}>{fmtDate(m.next_service_on)}</span> : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!ms.length && <p className="muted">No machines yet.</p>}
      </div>

      <h2>Open faults</h2>
      <div className="card"><ul className="plain">{(faults ?? []).map((f) => (
        <li key={f.id}><span className={`badge ${SEV[f.severity]}`}>{f.severity}</span> <a href={`/mill/machines/${f.machine_id}`}>{name.get(f.machine_id)}</a> · {f.description} <span className="muted small">{f.number} · {fmtDate(f.reported_at)}{f.status === "in_work" ? " · in work" : ""}</span></li>
      ))}</ul>{!faults?.length && <p className="muted">No open faults.</p>}</div>

      <h2>Open work orders</h2>
      <div className="card"><ul className="plain">{(orders ?? []).map((o) => (
        <li key={o.id}><a href={`/mill/machines/${o.machine_id}`}>{o.number}</a> · {name.get(o.machine_id)} · {o.kind} · {o.description}{o.due_on ? <span className={`badge ${o.due_on < today ? "warn" : ""}`}> due {fmtDate(o.due_on)}</span> : null}</li>
      ))}</ul>{!orders?.length && <p className="muted">No open work.</p>}</div>

      {!!serviceDue.length && <p className="muted">Service due within a week: {serviceDue.map((m) => m.code).join(", ")}.</p>}

      {canPlan && (
        <details className="card">
          <summary>Add a machine</summary>
          <form action={addMachine} className="grid2">
            <div><label>Code</label><input name="code" required placeholder="PM-3" /></div>
            <div><label>Name</label><input name="name" required placeholder="Pellet mill 3" /></div>
            <div><label>Area</label><input name="area" placeholder="Pelleting" /></div>
            <div><label>Service every (days)</label><input name="service_every_days" type="number" min="1" /></div>
            <button className="btn secondary" type="submit">Add machine</button>
          </form>
        </details>
      )}
    </Shell>
  );
}
