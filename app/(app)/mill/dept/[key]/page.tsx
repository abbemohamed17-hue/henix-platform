import Link from "next/link";
import { Icon } from "@/components/Icon";
import { notFound } from "next/navigation";
import { Shell } from "@/components/Shell";
import { deptStates } from "@/lib/board";
import { deptByKey, MILL_DEPTS } from "@/lib/departments";
import { millCtx } from "@/lib/mill";
import { supabaseServer } from "@/lib/supabase/server";

const STAFF = ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr", "mechanic"] as const;
const when = (t: string) => new Date(t).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" });

/** One department of the mill: what it does, its jobs, people, machines, today's checks and the latest logbook lines. */
export default async function DeptPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const d = deptByKey(key);
  if (!d) notFound();
  const c = await millCtx([...STAFF], "mill");
  const b = c.me.branch.id;
  const sb = await supabaseServer();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(new Date());
  const logCats = d.key === "machines" ? ["machines", "maintenance", "service"] : d.key === "office" ? ["office", "sales"] : [d.key];
  const [{ states }, { data: people }, { data: tasks }, { data: checks }, { data: log }, { data: jobs }] = await Promise.all([
    deptStates(sb, b, [d]),
    sb.from("staff_names").select("id, staff_no, full_name").eq("branch_id", b).eq("department", d.key).eq("is_active", true).order("full_name"),
    sb.from("routine_tasks").select("id, title, shift").eq("branch_id", b).eq("department", d.key).eq("is_active", true).order("sort"),
    sb.from("routine_checks").select("task_id, problem, note, done_at").eq("branch_id", b).eq("day", today),
    sb.from("log_entries").select("id, body, written_at, category").eq("branch_id", b).in("category", logCats).order("written_at", { ascending: false }).limit(8),
    d.areas ? sb.from("work_orders").select("id, number, description, machine_id, due_on").eq("branch_id", b).eq("status", "open").order("created_at").limit(20)
      : Promise.resolve({ data: [] as { id: string; number: string | null; description: string; machine_id: string | null; due_on: string | null }[] }),
  ]);
  const s = states[d.key];
  const ids = new Set(s.machines.map((m) => m.id));
  const myJobs = (jobs ?? []).filter((j) => d.areas === "*" || (j.machine_id && ids.has(j.machine_id)));
  const done = new Map((checks ?? []).map((x) => [x.task_id, x]));

  return (
    <Shell ctx={c} title={d.name} back="/">
      <div className="dept-hero" style={{ ["--dc" as string]: d.color }}>
        <span className="dept-icon" aria-hidden><Icon name={d.icon} size={30} /></span>
        <div>
          <p className="eyebrow">Department · {c.me.branch.name}</p>
          <h1>{d.name}</h1>
          <p>{d.does}</p>
        </div>
        <span className={`light-pill ${s.light}`}><i />{s.line}</span>
      </div>

      <div className="dept-actions">
        {d.links.map(([href, l]) => <Link key={href} href={href} className="btn secondary">{l}</Link>)}
      </div>

      <div className="dept-grid">
        <section className="panel">
          <div className="panel-head"><b>Their jobs</b></div>
          <ul className="dept-jobs">{d.jobs.map((j) => <li key={j}>{j}</li>)}</ul>
        </section>

        <section className="panel">
          <div className="panel-head"><b>Today&apos;s checks</b><Link className="small" href={`/routines?dept=${d.key}`}>Tick →</Link></div>
          {(tasks ?? []).map((t) => {
            const x = done.get(t.id);
            return (
              <div key={t.id} className="reg-row">
                <span>{t.title}{t.shift ? <small className="muted"> · {t.shift}</small> : null}</span>
                <span className={`pill ${x ? (x.problem ? "bad" : "ok") : "warn"}`}>{x ? (x.problem ? "problem" : "done") : "to do"}</span>
              </div>
            );
          })}
          {!tasks?.length && <p className="muted small">No daily checks yet. <Link href="/routines">Add them</Link>.</p>}
        </section>

        {d.areas && (
          <section className="panel">
            <div className="panel-head"><b>Machines</b><Link className="small" href="/mill/machines">All →</Link></div>
            <div className="mach-chips">
              {s.machines.map((m) => (
                <Link key={m.id} href={`/mill/machines/${m.id}`} className={`mach-chip ${m.status}`}>
                  <i /><b>{m.code}</b><span>{m.name}</span>{m.area && <small>{m.area}</small>}
                </Link>
              ))}
            </div>
            {!s.machines.length && <p className="muted small">No machine with a matching area yet.</p>}
          </section>
        )}

        {(s.lockouts.length > 0 || myJobs.length > 0) && (
          <section className="panel">
            <div className="panel-head"><b>Locked areas and open work</b></div>
            {s.lockouts.map((l) => (
              <div key={l.id} className="reg-row"><span className="ii"><Icon name="lock" size={14} /> <b>{l.area}</b> · {l.reason}</span><span className={`pill ${l.risk === "high" ? "bad" : "warn"}`}>{l.risk} risk</span></div>
            ))}
            {myJobs.map((j) => (
              <div key={j.id} className="reg-row"><span className="ii"><Icon name="wrench" size={14} /> {j.number} · {j.description}</span><span className="muted small">{j.due_on ? `due ${j.due_on}` : ""}</span></div>
            ))}
          </section>
        )}

        <section className="panel">
          <div className="panel-head"><b>People</b></div>
          {(people ?? []).map((p) => <div key={p.id} className="reg-row"><span>{p.full_name}</span><span className="muted small">{p.staff_no}</span></div>)}
          {!people?.length && <p className="muted small">Nobody is in this department yet. Set the department on the staff card.</p>}
        </section>

        <section className="panel">
          <div className="panel-head"><b>Logbook</b><Link className="small" href={`/log?dept=${d.key}&days=7#read`}>Read all →</Link></div>
          {(log ?? []).map((e) => <div key={e.id} className="log-line"><small className="muted">{when(e.written_at)}</small><p>{e.body}</p></div>)}
          {!log?.length && <p className="muted small">Nothing written yet.</p>}
        </section>
      </div>

      <h2 className="section-title" style={{ marginTop: 18 }}>Other departments</h2>
      <div className="dept-tabs">
        {MILL_DEPTS.filter((x) => x.key !== d.key).map((x) => (
          <Link key={x.key} href={`/mill/dept/${x.key}`} style={{ ["--dc" as string]: x.color }}><Icon name={x.icon} size={16} />{x.name}</Link>
        ))}
      </div>
    </Shell>
  );
}
