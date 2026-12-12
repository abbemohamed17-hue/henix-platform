import Link from "next/link";
import { Icon } from "@/components/Icon";
import { BoardClock, BoardRefresh } from "@/components/BoardLive";
import { loadBoard } from "@/lib/board";
import { label, millCtx } from "@/lib/mill";
import { formatMinor } from "@/lib/money";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const dayName = (d: string) => new Date(`${d}T12:00:00+03:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", timeZone: "Africa/Nairobi" });
const time = (t: string | null) => t ? new Date(t).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" }) : "—";

/** Morning meeting board for the mill: made for a TV on the wall, also works on a phone. Refreshes itself. */
export default async function BoardPage() {
  const { me } = await millCtx(["owner", "storekeeper", "production_operator", "gate_clerk", "hr", "mechanic"], "mill");
  const b = await loadBoard(await supabaseServer(), me.branch.id);
  const max = Math.max(1, ...b.byDay.map((d) => d.bags));
  const month = new Date(`${b.today}T12:00:00+03:00`).toLocaleDateString("en-GB", { month: "long", timeZone: "Africa/Nairobi" });

  return (
    <div className="board">
      <header className="bd-head">
        <Link href="/" className="bd-brand" title={`Back to ${me.company.short_name}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {me.company.logo_url && <img src={me.company.logo_url} alt="" />}
          <span><b>{me.company.short_name} · {me.branch.name}</b><small>Morning meeting</small></span>
        </Link>
        <BoardClock />
        <BoardRefresh seconds={60} />
      </header>

      {(b.messages.length > 0 || b.lockouts.length > 0) && (
        <div className="bd-alerts">
          {b.lockouts.map((l) => (
            <div key={l.id} className={`bd-alert lock risk-${l.risk}`}>
              <b className="ii"><Icon name="lock" size={18} /> {l.area} locked</b><span>{l.reason} · {label(l.risk)} risk · until {time(l.expected_end_at)}</span>
            </div>
          ))}
          {b.messages.map((m) => (
            <div key={m.id} className={`bd-alert msg lvl-${m.level}`}>
              <b><Icon name={m.level === "urgent" ? "siren" : "megaphone"} size={18} /> {m.title}</b>{m.body && <span>{m.body}</span>}
            </div>
          ))}
        </div>
      )}

      <div className="bd-grid">
        <section className="bd-card bd-safety">
          <h2>Safety · {month}</h2>
          <p className="bd-big">{b.safeDays}<small> days without a safety entry</small></p>
          <div className="bd-cal">
            {b.calendar.map((d) => (
              <span key={d.day} className={`bd-day ${d.state}`} title={d.notes.length ? `${d.date}: ${d.notes.join(" · ")}` : d.date}>{d.day}</span>
            ))}
          </div>
          <p className="bd-legend"><i className="green" /> no entry <i className="red" /> safety entry in the logbook</p>
        </section>

        <section className="bd-card bd-prod">
          <h2>Production</h2>
          <div className="bd-kpis">
            <p className="bd-big">{b.producedToday.toLocaleString("en-US")}<small> bags today</small></p>
            <p className="bd-big">{b.producedWeek.toLocaleString("en-US")}<small> bags, 7 days</small></p>
          </div>
          <div className="bd-bars">
            {b.byDay.map((d) => (
              <div key={d.date} className={`bd-bar ${d.date === b.today ? "today" : ""}`}>
                <span style={{ height: `${Math.round((d.bags / max) * 100)}%` }} />
                <small>{d.bags || ""}</small><em>{dayName(d.date)}</em>
              </div>
            ))}
          </div>
          <table className="bd-table">
            <thead><tr><th>Product</th><th>Today</th><th>7 days</th></tr></thead>
            <tbody>
              {b.production.slice(0, 6).map((p) => <tr key={p.name}><td>{p.name}</td><td>{p.today.toLocaleString("en-US")}</td><td>{p.week.toLocaleString("en-US")}</td></tr>)}
              {!b.production.length && <tr><td colSpan={3} className="bd-muted">No posted batches in the last 7 days.</td></tr>}
            </tbody>
          </table>
        </section>

        <section className="bd-card bd-areas">
          <h2>Areas now</h2>
          <div className="bd-lights">
            {b.areas.map((a) => (
              <div key={a.name} className="bd-light">
                <span className={`dot ${a.light}`} aria-label={a.light} />
                <b>{a.name}</b>
                <small>{a.note}{a.machines ? ` · ${a.stopPct}% stopped today` : ""}</small>
              </div>
            ))}
            {!b.areas.length && <p className="bd-muted">Add machines with an area to see them here.</p>}
          </div>
        </section>

        <section className="bd-card bd-waste">
          <h2>Waste · top 3, 30 days</h2>
          {b.wasteTop.map((w, i) => (
            <div key={w.cause} className="bd-rank">
              <span className="n">{i + 1}</span>
              <b>{label(w.cause)}</b>
              <small>{[w.bags ? `${w.bags.toLocaleString("en-US")} bags` : "", w.kg ? `${w.kg.toLocaleString("en-US")} kg` : ""].filter(Boolean).join(" + ")}</small>
              <em>{formatMinor(w.loss, w.currency)}</em>
            </div>
          ))}
          {!b.wasteTop.length && <p className="bd-muted">No waste registered.</p>}
        </section>

        <section className="bd-card bd-week">
          <h2>This week</h2>
          <div className="bd-days">
            {b.plan.map((d) => (
              <div key={d.date} className={`bd-col ${d.date === b.today ? "today" : ""} ${d.date < b.today ? "past" : ""}`}>
                <b>{dayName(d.date)}</b>
                {d.batches.map((x) => <span key={x.id} className="bd-chip batch">{x.label}</span>)}
                {d.trucks.map((x) => <span key={x.id} className="bd-chip truck"><Icon name="truck" size={13} /> {x.label}</span>)}
              </div>
            ))}
          </div>
          <p className="bd-legend">Planned batches (drafts) and trucks loaded for Mogadishu.</p>
        </section>
      </div>
    </div>
  );
}
