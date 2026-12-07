import { notFound } from "next/navigation";
import { MillBanner } from "@/components/MillDemo";
import { Shell } from "@/components/Shell";
import { demoEnabled } from "@/lib/demo";
import { TRACE } from "@/lib/demo-mill";
import { ctx } from "@/lib/session";

export default async function Trace() {
  const c = await ctx({ roles: ["owner"] });
  if (!demoEnabled()) notFound();
  const step = (n: number, title: string, body: string) => (
    <div className="card"><small className="muted">Step {n}</small><h3 style={{ margin: "2px 0" }}>{title}</h3><div>{body}</div></div>
  );
  return (
    <Shell ctx={c} title="Trace a bag" back="/">
      <MillBanner />
      <p className="muted">A customer complains about a bag. In four taps you see where it was made and which farmers delivered what went into it.</p>
      {step(1, "The bag", TRACE.bag)}
      {step(2, "The lot in Mogadishu", TRACE.lot)}
      {step(3, "The production batch", TRACE.batch)}
      <div className="card table-wrap">
        <small className="muted">Step 4</small><h3 style={{ margin: "2px 0" }}>Raw materials in this batch</h3>
        <table><thead><tr><th>Material</th><th>Used</th><th>Delivery</th><th>Supplier</th></tr></thead>
          <tbody>{TRACE.inputs.map((r) => <tr key={r[2]}>{r.map((x) => <td key={x}>{x}</td>)}</tr>)}</tbody></table>
      </div>
    </Shell>
  );
}
