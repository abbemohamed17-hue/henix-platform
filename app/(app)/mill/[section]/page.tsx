import Link from "next/link";
import { notFound } from "next/navigation";
import { CellView, MillBanner } from "@/components/MillDemo";
import { Shell } from "@/components/Shell";
import { demoEnabled } from "@/lib/demo";
import { SECTIONS, section } from "@/lib/demo-mill";
import { ctx } from "@/lib/session";

export default async function MillSection({ params }: { params: Promise<{ section: string }> }) {
  const c = await ctx({ roles: ["owner"] });
  const s = section((await params).section);
  if (!s || !demoEnabled()) notFound();
  return (
    <Shell ctx={c} title={s.title} back="/">
      <MillBanner />
      <p className="muted">{s.intro}</p>
      {s.kpis && (
        <div className="kpis">{s.kpis.map(([k, v]) => <div key={k} className="kpi"><small>{k}</small><b>{v}</b></div>)}</div>
      )}
      <div className="card table-wrap">
        <table>
          <thead><tr>{s.columns.map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{s.rows.map((r, i) => <tr key={i}>{r.map((cell, j) => <td key={j}><CellView c={cell} /></td>)}</tr>)}</tbody>
        </table>
      </div>
      <div className="row">
        {SECTIONS.filter((x) => x.key !== s.key).map((x) => (
          <Link key={x.key} className="btn small secondary" href={`/mill/${x.key}`}>{x.title}</Link>
        ))}
      </div>
    </Shell>
  );
}
