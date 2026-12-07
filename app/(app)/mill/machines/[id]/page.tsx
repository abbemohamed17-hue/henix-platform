import { notFound } from "next/navigation";
import { Flash, Money, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { millCtx } from "@/lib/mill";
import { supabaseServer } from "@/lib/supabase/server";
import { closeWorkOrder, createWorkOrder, reportFault, setMachineDown } from "../../actions";

const hours = (a: string, b: string | null) => ((new Date(b ?? Date.now()).getTime() - new Date(a).getTime()) / 36e5).toFixed(1);

// One machine: status, faults, work orders (plan and close), downtime history.
export default async function MachinePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const c = await millCtx(["owner", "storekeeper", "production_operator", "gate_clerk", "hr"], "mill");
  const { me } = c;
  const { id } = await params;
  const sp = await searchParams;
  const canPlan = ["owner", "storekeeper", "production_operator"].includes(me.role);
  const sb = await supabaseServer();
  const [{ data: m }, { data: faults }, { data: orders }, { data: down }, { data: staff }] = await Promise.all([
    sb.from("machine_status").select("*").eq("id", id).maybeSingle(),
    sb.from("fault_reports").select("*").eq("machine_id", id).order("reported_at", { ascending: false }).limit(30),
    sb.from("work_orders").select("*").eq("machine_id", id).order("created_at", { ascending: false }).limit(30),
    sb.from("downtime").select("*").eq("machine_id", id).order("started_at", { ascending: false }).limit(20),
    sb.from("staff_names").select("id, full_name").eq("branch_id", me.branch.id).order("full_name"),
  ]);
  if (!m) notFound();
  const who = new Map((staff ?? []).map((s) => [s.id, s.full_name]));
  const openFaults = (faults ?? []).filter((f) => f.status !== "closed");
  const here = `/mill/machines/${id}`;
  return (
    <Shell ctx={c} title={`${m.code} · ${m.name}`} back="/mill/machines">
      <Flash sp={sp} />
      <div className="kpis">
        <div className="kpi"><small>Status</small><b>{m.status === "down" ? "Stopped" : m.status === "attention" ? "Work open" : "Running"}</b></div>
        <div className="kpi"><small>Down this month</small><b>{m.down_hours_month} h</b></div>
        <div className="kpi"><small>Last service</small><b>{m.last_service_on ? fmtDate(m.last_service_on) : "–"}</b></div>
        <div className="kpi"><small>Next service</small><b>{m.next_service_on ? fmtDate(m.next_service_on) : "–"}</b>{m.service_every_days ? <small>every {m.service_every_days} days</small> : null}</div>
      </div>
      {canPlan && (
        <form action={setMachineDown} className="row">
          <input type="hidden" name="machine_id" value={id} />
          {m.status === "down"
            ? <><input type="hidden" name="down" value="0" /><button className="btn" type="submit">Mark as running again</button></>
            : <><input type="hidden" name="down" value="1" /><input name="reason" placeholder="Why stopped (e.g. no power)" /><button className="btn secondary" type="submit">Mark as stopped</button></>}
        </form>
      )}

      <h2>Work orders</h2>
      <div className="card">
        {(orders ?? []).map((o) => (
          <div key={o.id} style={{ borderBottom: "1px solid #eee", padding: "6px 0" }}>
            <b>{o.number}</b> · {o.kind} · {o.description}
            {o.assigned_to ? ` · ${who.get(o.assigned_to) ?? ""}` : ""}{o.due_on ? ` · due ${fmtDate(o.due_on)}` : ""}{" "}
            <span className={`badge ${o.status === "done" ? "ok" : "warn"}`}>{o.status}</span>
            {o.status === "done" && <div className="muted small">Done {fmtDateTime(o.done_at)}{o.labour_hours ? ` · ${o.labour_hours} h work` : ""}{o.parts_cost_minor ? <> · parts <Money minor={o.parts_cost_minor} currency={o.currency ?? me.branch.currency} /></> : null}{o.result_note ? ` · ${o.result_note}` : ""}</div>}
            {o.status === "open" && canPlan && (
              <form action={closeWorkOrder} className="row" style={{ marginTop: 4 }}>
                <input type="hidden" name="id" value={o.id} /><input type="hidden" name="back" value={here} />
                <input name="hours" type="number" step="0.5" min="0" placeholder="Hours" style={{ maxWidth: 90 }} />
                <input name="parts" inputMode="decimal" placeholder={`Parts (${me.branch.currency})`} style={{ maxWidth: 130 }} />
                <input name="note" placeholder="What was done" />
                <button className="btn small" type="submit">Close</button>
              </form>
            )}
          </div>
        ))}
        {!orders?.length && <p className="muted">No work orders yet.</p>}
      </div>
      {canPlan && (
        <form action={createWorkOrder} className="card grid2">
          <input type="hidden" name="machine_id" value={id} />
          <div><label>Kind</label><select name="kind"><option value="repair">Repair</option><option value="service">Service</option></select></div>
          <div><label>For fault</label><select name="fault_id"><option value="">None</option>{openFaults.map((f) => <option key={f.id} value={f.id}>{f.number}: {f.description.slice(0, 40)}</option>)}</select></div>
          <div style={{ gridColumn: "1 / -1" }}><label>Work to do</label><input name="description" required placeholder="e.g. Change die and rollers" /></div>
          <div><label>Who</label><select name="assigned_to"><option value="">Not decided</option>{(staff ?? []).map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select></div>
          <div><label>Due</label><input type="date" name="due_on" /></div>
          <button className="btn" type="submit">Create work order</button>
        </form>
      )}

      <h2>Faults</h2>
      <div className="card"><ul className="plain">{(faults ?? []).map((f) => (
        <li key={f.id}><b>{f.number}</b> · {f.description} · <span className={`badge ${f.severity === "high" ? "bad" : f.severity === "medium" ? "warn" : ""}`}>{f.severity}</span> <span className="muted small">{fmtDateTime(f.reported_at)} · {f.status.replace("_", " ")}</span></li>
      ))}</ul>{!faults?.length && <p className="muted">No faults reported.</p>}</div>
      {me.role !== "accountant" && (
        <form action={reportFault} className="row">
          <input type="hidden" name="machine_id" value={id} /><input type="hidden" name="back" value={here} />
          <input name="description" required placeholder="Report a new fault" />
          <select name="severity" defaultValue="medium"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select>
          <label className="row"><input type="checkbox" name="stops" /> Stopped</label>
          <button className="btn secondary small" type="submit">Report</button>
        </form>
      )}

      <h2>Downtime</h2>
      <div className="card"><ul className="plain">{(down ?? []).map((d) => (
        <li key={d.id}>{fmtDateTime(d.started_at)} → {d.ended_at ? fmtDateTime(d.ended_at) : <b>still stopped</b>} · {hours(d.started_at, d.ended_at)} h{d.reason ? ` · ${d.reason}` : ""}</li>
      ))}</ul>{!down?.length && <p className="muted">No downtime recorded.</p>}</div>
    </Shell>
  );
}
