import Link from "next/link";
import { Icon } from "@/components/Icon";
import { deptStates, type Lockout, type Message } from "@/lib/board";
import { MILL_DEPTS } from "@/lib/departments";
import type { Ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

const until = (t: string | null) => t ? new Date(t).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" }) : "until removed";

/** One click to any department or machine: coloured department tiles with a light, then every machine as a chip. */
export async function FactoryDashboard({ c }: { c: Ctx }) {
  const { states, notices, machines } = await deptStates(await supabaseServer(), c.me.branch.id, MILL_DEPTS);
  return (
    <section className="section">
      <div className="row between factory-head">
        <div><p className="eyebrow">Your factory</p><h2 className="section-title">Click a department or a machine</h2></div>
        <div className="row">
          <Link className="btn secondary" href="/mill/center"><Icon name="grid" size={16} /> Menu centre</Link>
          <Link className="btn" href="/mill/board"><Icon name="tv" size={16} /> Morning board</Link>
        </div>
      </div>
      <Notices messages={notices.messages} lockouts={notices.lockouts} />
      <div className="dept-tiles">
        {MILL_DEPTS.map((d) => {
          const s = states[d.key];
          return (
            <Link key={d.key} href={`/mill/dept/${d.key}`} className="dept-tile" style={{ ["--dc" as string]: d.color }}>
              <span className="dt-icon" aria-hidden><Icon name={d.icon} size={22} /></span>
              <b>{d.name}</b>
              <small><i className={`lt ${s.light}`} />{s.line}</small>
            </Link>
          );
        })}
      </div>
      {machines.length > 0 && (
        <div className="mach-chips" style={{ marginTop: 12 }}>
          {machines.map((m) => (
            <Link key={m.id} href={`/mill/machines/${m.id}`} className={`mach-chip ${m.status}`} title={m.area ?? ""}>
              <i /><b>{m.code}</b><span>{m.name}</span>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}

/** Important messages valid today and active lockouts. */
export function Notices({ messages, lockouts }: { messages: Message[]; lockouts: Lockout[] }) {
  if (!messages.length && !lockouts.length) return null;
  return (
    <div className="notice-grid">
      {messages.length > 0 && (
        <div className="panel">
          <div className="panel-head"><b className="ph-i"><Icon name="megaphone" size={16} /> Important messages</b><Link className="small" href="/mill/notices">All →</Link></div>
          {messages.map((m) => (
            <div key={m.id} className={`note-row lvl-${m.level}`}>
              <b>{m.title}</b>{m.body && <p>{m.body}</p>}<small className="muted">Valid to {m.valid_to}</small>
            </div>
          ))}
        </div>
      )}
      {lockouts.length > 0 && (
        <div className="panel">
          <div className="panel-head"><b className="ph-i"><Icon name="lock" size={16} /> Active lockouts</b><Link className="small" href="/mill/notices#lock">Manage →</Link></div>
          <div className="table-wrap"><table className="oc-table">
            <thead><tr><th>Area</th><th>Risk</th><th>Started</th><th>Expected end</th></tr></thead>
            <tbody>{lockouts.map((l) => (
              <tr key={l.id}><td><b>{l.area}</b><div className="muted small">{l.reason}{l.staff ? ` · ${l.staff.full_name}` : ""}</div></td>
                <td><span className={`pill ${l.risk === "high" ? "bad" : l.risk === "medium" ? "warn" : "ok"}`}>{l.risk}</span></td>
                <td className="muted small">{until(l.started_at)}</td><td className="muted small">{until(l.expected_end_at)}</td></tr>
            ))}</tbody>
          </table></div>
        </div>
      )}
    </div>
  );
}
