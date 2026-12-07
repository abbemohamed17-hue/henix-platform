import Link from "next/link";
import { MILL_ALERTS, MILL_KPIS, SECTIONS, type Cell } from "@/lib/demo-mill";

export function MillBanner() {
  return (
    <div className="notice info">
      <b>Demo of the Ngong mill.</b> Sample data that shows how the mill would work in this system (planned phase 5). Nothing on these screens is saved.
    </div>
  );
}

export function MillHome() {
  return (
    <>
      <MillBanner />
      <div className="kpis">
        {MILL_KPIS.map(([label, value, href]) => (
          <Link key={label} className="kpi" href={href}><small>{label}</small><b>{value}</b></Link>
        ))}
      </div>
      {MILL_ALERTS.map((a) => <div key={a} className="notice warn">⚠ {a}</div>)}
      <h2>Mill</h2>
      <div className="tiles" style={{ marginBottom: 14 }}>
        {SECTIONS.map((s) => (
          <Link key={s.key} href={`/mill/${s.key}`} className="tile"><span>{s.title}</span><small>→</small></Link>
        ))}
        <Link href="/mill/trace" className="tile"><span>Trace a bag</span><small>→</small></Link>
        <Link href="/staff" className="tile"><span>Staff register</span><small>→</small></Link>
      </div>
    </>
  );
}

export function CellView({ c }: { c: Cell }) {
  if (typeof c !== "object") return <>{typeof c === "number" ? c.toLocaleString("en-US") : c}</>;
  if (c.href) return <Link href={c.href}>{c.text}</Link>;
  if (c.badge !== undefined) return <span className={`badge ${c.badge}`}>{c.text}</span>;
  return <>{c.text}</>;
}
