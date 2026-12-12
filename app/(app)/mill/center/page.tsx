import Link from "next/link";
import { Icon } from "@/components/Icon";
import { Shell } from "@/components/Shell";
import { MILL_DEPTS } from "@/lib/departments";
import { menuFor } from "@/lib/menu";
import { millCtx } from "@/lib/mill";

const STAFF = ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr", "mechanic"] as const;

const COMMON: { title: string; icon: string; color: string; links: [string, string][] }[] = [
  { title: "Report & logbooks", icon: "siren", color: "#B3261E", links: [["/service", "Report a problem"], ["/log#write", "Write in the logbook"], ["/log", "Read the logbook"], ["/routines", "Daily checks"]] },
  { title: "Reports & trends", icon: "trend", color: "#1F5132", links: [["/mill/board", "Morning board"], ["/reports", "Reports"], ["/mill/trace", "Trace a bag"], ["/waste", "Waste"]] },
  { title: "Messages & safety", icon: "megaphone", color: "#8A5A12", links: [["/mill/notices", "Important messages"], ["/mill/notices#lock", "Lock an area"], ["/log?dept=safety", "Safety log"]] },
];

/** Menu centre: everything in the mill, one click away, grouped by department in coloured blocks. */
export default async function CenterPage() {
  const c = await millCtx([...STAFF], "mill");
  // only show links to screens this person may open
  const allowed = new Set(menuFor(c.me).map((m) => m.href.split("?")[0].split("#")[0]));
  allowed.add("/mill/dept");
  const ok = (href: string) => {
    const path = href.split("?")[0].split("#")[0];
    return allowed.has(path) || path === "/log" || path === "/service" || path === "/routines";
  };
  const deptLinks = (links: [string, string][]) => links.filter(([h]) => ok(h));

  return (
    <Shell ctx={c} title="Menu centre" back="/">
      <p className="muted" style={{ marginTop: 0 }}>Everything in {c.me.branch.name}, one click away. Tap a department name to see its page.</p>
      <div className="center-grid">
        {MILL_DEPTS.map((d) => (
          <section key={d.key} className="center-block" style={{ ["--dc" as string]: d.color }}>
            <Link href={`/mill/dept/${d.key}`} className="center-title"><span className="ci"><Icon name={d.icon} size={18} /></span>{d.name}<em>→</em></Link>
            <div className="center-links">
              {deptLinks(d.links).map(([h, l]) => <Link key={h} href={h}>{l}</Link>)}
            </div>
          </section>
        ))}
        {COMMON.map((g) => (
          <section key={g.title} className="center-block" style={{ ["--dc" as string]: g.color }}>
            <p className="center-title"><span className="ci"><Icon name={g.icon} size={18} /></span>{g.title}</p>
            <div className="center-links">
              {deptLinks(g.links).map(([h, l]) => <Link key={h} href={h}>{l}</Link>)}
            </div>
          </section>
        ))}
      </div>
    </Shell>
  );
}
