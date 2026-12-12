import { Flash, Shell } from "@/components/Shell";
import { SubmitButton } from "@/components/SubmitButton";
import type { SP } from "@/lib/flash";
import { fmtDateTime } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { assignFault, closeJob } from "../service/actions";

type Fault = { id: string; number: string; asset: string | null; description: string; cause: string | null; severity: string; reported_at: string; machines: { code: string; name: string } | null };

/** Mechanic portal. Mechanics see their own jobs and the open faults; the owner sees everything. */
export default async function JobsPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper", "production_operator", "mechanic"] });
  const { me } = c;
  const sb = await supabaseServer();
  const mine = me.role === "mechanic";
  let q = sb.from("work_orders").select("id, number, description, due_on, assigned_to, created_at, fault_reports(number, asset, cause), machines(code, name)")
    .eq("branch_id", me.branch.id).eq("status", "open").order("created_at");
  if (mine) q = q.eq("assigned_to", me.staff_id ?? "00000000-0000-0000-0000-000000000000");
  const [{ data: jobs }, { data: open }, { data: staff }] = await Promise.all([
    q,
    sb.from("fault_reports").select("id, number, asset, description, cause, severity, reported_at, machines(code, name)")
      .eq("branch_id", me.branch.id).eq("status", "open").order("reported_at"),
    sb.from("staff").select("id, staff_no, full_name, title").eq("branch_id", me.branch.id).eq("is_active", true).order("full_name"),
  ]);
  const who = new Map((staff ?? []).map((s) => [s.id, `${s.staff_no} ${s.full_name}`]));
  const mechanics = (staff ?? []).sort((a, b) => Number(/mechanic|electric/i.test(b.title ?? "")) - Number(/mechanic|electric/i.test(a.title ?? "")));
  return (
    <Shell ctx={c} title={mine ? "My jobs" : "Mechanic jobs"} back="/">
      <Flash sp={await searchParams} />
      <div className="stats">
        <div className="stat"><small>{mine ? "My open jobs" : "Open jobs"}</small><b>{jobs?.length ?? 0}</b></div>
        <div className="stat"><small>Faults not given to anyone</small><b>{open?.length ?? 0}</b></div>
      </div>

      <section className="section">
        <p className="eyebrow">Work</p>
        <h2 className="section-title">{mine ? "My jobs" : "Jobs in progress"}</h2>
        {!jobs?.length && <p className="muted">No open jobs.</p>}
        {(jobs ?? []).map((j) => {
          const m = j.machines as unknown as { code: string; name: string } | null;
          const f = j.fault_reports as unknown as { number: string; asset: string | null; cause: string | null } | null;
          return (
            <details key={j.id} className="card">
              <summary className="wrap"><b>{j.number}</b> · {m ? `${m.code} ${m.name}` : f?.asset} — {j.description}
                <div className="small muted">{j.assigned_to ? who.get(j.assigned_to) : "Not assigned"}{j.due_on ? ` · due ${j.due_on}` : ""}{f?.cause ? ` · Cause: ${f.cause}` : ""}</div></summary>
              <form action={closeJob} className="form-grid" style={{ marginTop: 10 }}>
                <input type="hidden" name="order_id" value={j.id} />
                <div className="field"><label>Hours worked</label><input name="hours" inputMode="decimal" /></div>
                <div className="field"><label>Parts cost ({me.branch.currency})</label><input name="parts" inputMode="decimal" /></div>
                <div className="field" style={{ gridColumn: "1 / -1" }}><label>What was done</label><input name="note" maxLength={500} placeholder="e.g. New belt fitted, tested 10 min" /></div>
                <SubmitButton className="btn">Mark as fixed</SubmitButton>
              </form>
            </details>
          );
        })}
      </section>

      <section className="section">
        <p className="eyebrow">Reported</p>
        <h2 className="section-title">Open faults</h2>
        {!open?.length && <p className="muted">No open faults.</p>}
        {(open as unknown as Fault[] ?? []).map((f) => (
          <div key={f.id} className="card wrap">
            <b>{f.number} · {f.machines ? `${f.machines.code} ${f.machines.name}` : f.asset}</b> {f.severity === "high" && <span className="badge warn">High</span>}
            <div>{f.description}</div>
            {f.cause && <div className="small muted">Cause: {f.cause}</div>}
            <div className="small muted">{fmtDateTime(f.reported_at)}</div>
            <form action={assignFault} className="row" style={{ marginTop: 8, alignItems: "flex-end" }}>
              <input type="hidden" name="fault_id" value={f.id} />
              <div style={{ minWidth: 200 }}><label>Give to</label>
                <select name="assigned" defaultValue={mine ? me.staff_id ?? "" : ""}>
                  <option value="">— nobody yet —</option>
                  {mechanics.map((s) => <option key={s.id} value={s.id}>{s.staff_no} {s.full_name}{s.title ? ` · ${s.title}` : ""}</option>)}
                </select></div>
              <div><label>Due</label><input name="due" type="date" /></div>
              <SubmitButton className="btn secondary">{mine ? "I take it" : "Create job"}</SubmitButton>
            </form>
          </div>
        ))}
      </section>
    </Shell>
  );
}
