import Link from "next/link";
import { FactoryDashboard } from "@/components/Factory";
import { Money } from "@/components/Shell";
import { demoEnabled } from "@/lib/demo";
import { SECTIONS } from "@/lib/demo-mill";
import { greeting, Modules, NeedsAttention, type Attention } from "@/components/Modules";
import { kg, tonnes } from "@/lib/mill";
import { opsAttention } from "@/lib/ops-attention";
import type { Ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

// Screens that are now real; the rest of the demo sections stay as sample data.
const REAL = new Set(["suppliers", "intake", "raw-store", "recipes", "production", "machines", "stock", "cargo", "sales", "invoices", "expenses"]);

export async function MillLiveHome({ c, view = {} }: { c: Ctx; view?: Record<string, string> }) {
  const { me } = c;
  const sb = await supabaseServer();
  const today = new Date().toISOString().slice(0, 10);
  const money = me.role === "owner" || me.role === "accountant";
  const [{ data: today_d }, { count: pending }, { data: raw }, { data: owed }, { data: batches }] = await Promise.all([
    sb.from("deliveries").select("net_kg").eq("branch_id", me.branch.id).eq("received_on", today).neq("status", "rejected"),
    sb.from("deliveries").select("id", { count: "exact", head: true }).eq("branch_id", me.branch.id).eq("status", "pending"),
    sb.from("raw_stock").select("name, kg, reorder_level_kg, is_low").eq("branch_id", me.branch.id),
    money ? sb.from("supplier_balances").select("owed_minor").eq("branch_id", me.branch.id) : Promise.resolve({ data: [] }),
    sb.from("batches").select("bags_out").eq("branch_id", me.branch.id).eq("produced_on", today).eq("status", "posted"),
  ]);
  const { data: sold } = money || me.role === "sales_clerk"
    ? await sb.from("invoice_status").select("total_minor, is_void").eq("branch_id", me.branch.id).eq("issued_on", today)
    : { data: [] as { total_minor: number; is_void: boolean }[] };
  const low = (raw ?? []).filter((r) => r.is_low && r.reorder_level_kg > 0);
  const { data: mach } = await sb.from("machine_status").select("id, code, name, status, next_service_on").eq("branch_id", me.branch.id).eq("is_active", true);
  const attn: Attention[] = [];
  if (pending) attn.push({ tag: `${pending} waiting`, title: `${pending} deliver${pending > 1 ? "ies" : "y"} at the gate to accept or reject`, href: "/mill/intake?show=pending", action: "Decide", tone: "bad" });
  for (const m of (mach ?? []).filter((x) => x.status === "down")) attn.push({ tag: "Stopped", title: `${m.code} ${m.name} is not running`, href: `/mill/machines/${m.id}`, action: "Open", tone: "bad" });
  for (const m of (mach ?? []).filter((x) => x.status !== "down" && x.next_service_on && x.next_service_on <= today)) attn.push({ tag: "Service due", title: `${m.code} ${m.name}, due ${m.next_service_on}`, href: `/mill/machines/${m.id}`, action: "Plan work" });
  for (const r of low) attn.push({ tag: "Low", title: `${r.name}: ${kg(r.kg)} left`, href: "/mill/raw-store", action: "View store" });
  attn.push(...(await opsAttention(c)));
  const demo = demoEnabled() ? SECTIONS.filter((s) => !REAL.has(s.key)) : [];
  const list = view.list === "batches" ? "batches" : view.list === "machines" ? "machines" : "deliveries";
  const recent = list === "batches"
    ? await sb.from("batches").select("id, number, produced_on, bags_out, status").eq("branch_id", me.branch.id).order("produced_on", { ascending: false }).limit(8)
    : list === "deliveries"
      ? await sb.from("deliveries").select("id, number, received_on, net_kg, status, suppliers(name), materials(name)").eq("branch_id", me.branch.id).order("created_at", { ascending: false }).limit(8)
      : { data: [] };
  const rows = (recent.data ?? []) as unknown as Record<string, unknown>[];
  const receivedKg = (today_d ?? []).reduce((a, d) => a + d.net_kg, 0);
  const soldToday = (sold ?? []).filter((x) => !x.is_void).reduce((a, x) => a + Number(x.total_minor), 0);
  const owedTotal = (owed ?? []).reduce((a, o) => a + Number(o.owed_minor), 0);
  const down = (mach ?? []).filter((x) => x.status === "down").length;
  const now = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" }).format(new Date());
  const pill = (st: string) => <span className={`pill ${st === "pending" || st === "draft" || st === "attention" ? "warn" : st === "rejected" || st === "down" ? "bad" : "ok"}`}>{st}</span>;
  return (
    <>
      <div className="oc-head">
        <div>
          <p className="eyebrow">{me.branch.name} mill operations centre</p>
          <h1>{greeting(me.full_name)}</h1>
          <p className="muted small">Updated {now} · {pending ? `${pending} deliver${pending > 1 ? "ies" : "y"} at the gate` : "gate clear"}{down ? ` · ${down} machine${down > 1 ? "s" : ""} stopped` : ""}</p>
        </div>
        <nav className="seg" aria-label="View">
          {([["deliveries", "Intake"], ["batches", "Production"], ["machines", "Machines"]] as const).map(([k, l]) => (
            <Link key={k} href={`/?list=${k}`} className={list === k ? "on" : ""}>{l}</Link>
          ))}
        </nav>
      </div>

      <div className="kpi5">
        <Link className="k" href="/mill/intake"><span className="k-label">Received today</span><span className={`k-tag ${pending ? "amber" : "green"}`}>{pending ?? 0} to decide</span><b className="num">{kg(receivedKg)}</b><small>raw material in</small></Link>
        <Link className="k" href="/mill/raw-store"><span className="k-label">Raw store</span><span className={`k-tag ${low.length ? "red" : "green"}`}>{low.length ? `${low.length} low` : "OK"}</span><b className="num">{tonnes((raw ?? []).reduce((a, r) => a + Number(r.kg), 0))}</b><small>{(raw ?? []).length} materials</small></Link>
        <Link className="k" href="/mill/production"><span className="k-label">Produced today</span><span className="k-tag mint">bags</span><b className="num">{(batches ?? []).reduce((a, b) => a + b.bags_out, 0).toLocaleString("en-US")}</b><small>posted batches</small></Link>
        <Link className="k" href="/mill/machines"><span className="k-label">Machines</span><span className={`k-tag ${down ? "red" : "green"}`}>{down ? `${down} stopped` : "all running"}</span><b className="num">{(mach ?? []).length}</b><small>in use</small></Link>
        {(money || me.role === "sales_clerk") && <Link className="k" href="/money?tab=invoices"><span className="k-label">Sold in Kenya</span><span className="k-tag green">today</span><b className="num"><Money minor={soldToday} currency={me.branch.currency} /></b><small>invoiced today</small></Link>}
      </div>

      {me.role !== "accountant" && <FactoryDashboard c={c} />}

      <div className="oc-grid">
        <div className="panel oc-left">
          <div className="panel-head"><b>Raw store</b><Link className="small" href="/mill/raw-store">Open →</Link></div>
          {[...(raw ?? [])].sort((a, z) => Number(z.kg) - Number(a.kg)).slice(0, 10).map((r) => (
            <div key={r.name} className="reg-row"><span>{r.name}</span><b className="num">{kg(Number(r.kg))}</b>{r.is_low && r.reorder_level_kg > 0 && <span className="pill bad">low</span>}</div>
          ))}
          {!raw?.length && <p className="muted small">No raw material yet.</p>}
        </div>

        <div className="panel oc-main">
          <div className="tabs-sm">
            <Link href="/?list=deliveries" className={list === "deliveries" ? "on" : ""}>Deliveries</Link>
            <Link href="/?list=batches" className={list === "batches" ? "on" : ""}>Batches</Link>
            <Link href="/?list=machines" className={list === "machines" ? "on" : ""}>Machines</Link>
          </div>
          <div className="table-wrap"><table className="oc-table">
            {list === "deliveries" && <><thead><tr><th>GRN</th><th>Supplier</th><th className="right">Net</th><th>Status</th></tr></thead><tbody>
              {rows.map((d) => <tr key={String(d.id)}><td><Link className="id-link" href="/mill/intake">{String(d.number)}</Link><div className="muted small">{(d.materials as { name: string } | null)?.name}</div></td><td>{(d.suppliers as { name: string } | null)?.name}</td><td className="right num">{kg(Number(d.net_kg))}</td><td>{pill(String(d.status))}</td></tr>)}
            </tbody></>}
            {list === "batches" && <><thead><tr><th>Batch</th><th>Date</th><th className="right">Bags</th><th>Status</th></tr></thead><tbody>
              {rows.map((x) => <tr key={String(x.id)}><td><Link className="id-link" href={`/mill/production/${x.id}`}>{String(x.number)}</Link></td><td className="muted">{String(x.produced_on)}</td><td className="right num">{Number(x.bags_out ?? 0).toLocaleString("en-US")}</td><td>{pill(String(x.status))}</td></tr>)}
            </tbody></>}
            {list === "machines" && <><thead><tr><th>Machine</th><th>Next service</th><th>Status</th></tr></thead><tbody>
              {(mach ?? []).map((m) => <tr key={m.id}><td><Link className="id-link" href={`/mill/machines/${m.id}`}>{m.code}</Link> {m.name}</td><td className="muted">{m.next_service_on ?? "—"}</td><td>{pill(String(m.status))}</td></tr>)}
            </tbody></>}
          </table></div>
          {list !== "machines" && !rows.length && <p className="muted small">Nothing yet.</p>}
        </div>

        <div className="oc-right">
          <NeedsAttention items={attn} />
          {money && (
            <div className="panel money-panel">
              <div className="panel-head"><b>Money</b></div>
              <div className="row between money-line"><span className="muted">Sold in Kenya today</span><b className="num"><Money minor={soldToday} currency={me.branch.currency} /></b></div>
              <div className="row between money-line"><span className="muted">Owed to suppliers</span><b className="num"><Money minor={owedTotal} currency={me.branch.currency} /></b></div>
              <Link className="small" href="/mill/suppliers">Open suppliers →</Link>
            </div>
          )}
        </div>
      </div>
      <Modules c={c} />
      {demo.length > 0 && me.role === "owner" && (
        <>
          <h2>More (sample data, later phases)</h2>
          <div className="tiles" style={{ marginBottom: 14 }}>
            {demo.map((s) => <Link key={s.key} href={`/mill/${s.key}`} className="tile"><span>{s.title}</span><small>demo →</small></Link>)}
          </div>
        </>
      )}
    </>
  );
}
