import Link from "next/link";
import { Icon } from "@/components/Icon";
import { GROUPS, META, menuFor } from "@/lib/menu";
import type { Ctx } from "@/lib/session";

const TITLES: Record<(typeof GROUPS)[number], string> = {
  Sell: "Selling", Stock: "Stock", Mill: "Mill", Ops: "Daily operations", Money: "Money", People: "People", Admin: "Settings",
};

/** The home screen modules: grouped cards with an icon and one line on what each does. */
export function Modules({ c }: { c: Ctx }) {
  const items = menuFor(c.me);
  return (
    <section className="section">
      <p className="eyebrow">Your modules</p>
      <h2 className="section-title">Everything in one place</h2>
      {GROUPS.map((g) => {
        const list = items.filter((m) => (META[m.href]?.group ?? "Admin") === g);
        if (!list.length) return null;
        return (
          <div key={g} className="module-group">
            <h3 className="group-title">{TITLES[g]}</h3>
            <div className="modules">
              {list.map((m) => (
                <Link key={m.href + m.key} href={m.href} className="module">
                  <span className="module-icon" aria-hidden><Icon name={META[m.href]?.icon ?? "grid"} size={20} /></span>
                  <span className="module-text">
                    <b>{c.t(m.key)}</b>
                    {META[m.href] && <small>{META[m.href].desc}</small>}
                  </span>
                </Link>
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}

export type Attention = { tag: string; title: string; note?: string; href: string; action: string; tone?: "warn" | "bad" };

/** "Needs attention": what someone has to act on now, each with one button. */
export function NeedsAttention({ items }: { items: Attention[] }) {
  return (
    <div className="panel" id="attention">
      <div className="panel-head"><b>Needs you now</b><span className="badge">{items.length}</span></div>
      {items.length === 0 && <p className="muted" style={{ margin: 0 }}>All clear. Nothing waits for you right now.</p>}
      {items.map((a, i) => (
        <div key={i} className="attn">
          <span className={`attn-tag ${a.tone ?? "warn"}`}>{a.tag}</span>
          <div className="attn-body"><b>{a.title}</b>{a.note && <small>{a.note}</small>}</div>
          <Link className="btn small secondary" href={a.href}>{a.action}</Link>
        </div>
      ))}
    </div>
  );
}

export function greeting(name: string) {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Africa/Mogadishu" }).format(new Date()));
  const part = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  return `${part}, ${name.split(" ")[0]}`;
}
