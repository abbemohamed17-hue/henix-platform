import { todayLocal } from "@/lib/format";
import { branchTitle } from "@/lib/branding";
import Link from "next/link";
import { FactoryDashboard } from "@/components/Factory";
import { Money } from "@/components/Shell";
import { demoEnabled } from "@/lib/demo";
import { SECTIONS } from "@/lib/demo-mill";
import { greeting, NeedsAttention, type Attention } from "@/components/Modules";
import { Icon } from "@/components/Icon";
import { kg, tonnes } from "@/lib/mill";
import { loadCost } from "@/lib/mill-plan-data";
import { opsAttention } from "@/lib/ops-attention";
import type { Ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

// Screens that are now real; the rest of the demo sections stay as sample data.
const REAL = new Set(["suppliers", "intake", "raw-store", "recipes", "production", "machines", "stock", "cargo", "sales", "invoices", "expenses"]);

export async function MillLiveHome({ c, view = {} }: { c: Ctx; view?: Record<string, string> }) {
  const { me } = c;
  const sb = await supabaseServer();
  const today = todayLocal();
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
  const monthStart = today.slice(0, 8) + "01";
  const [{ data: fin }, { data: loaded }] = await Promise.all([
    sb.from("mill_stock_by_product").select("bags").eq("branch_id", me.branch.id),
    sb.from("shipment_lines").select("bags, shipments!inner(date_loaded)").eq("branch_id", me.branch.id).gte("shipments.date_loaded", monthStart),
  ]);
  const { data: mach } = await sb.from("machine_status").select("id, code, name, status, next_service_on").eq("branch_id", me.branch.id).eq("is_active", true);
  const attn: Attention[] = [];
  if (pending) attn.push({ tag: `${pending} waiting`, title: `${pending} deliver${pending > 1 ? "ies" : "y"} at the gate to accept or reject`, href: "/mill/intake?show=pending", action: "Decide", tone: "bad" });
  for (const m of (mach ?? []).filter((x) => x.status === "down")) attn.push({ tag: "Stopped", title: `${m.code} ${m.name} is not running`, href: `/mill/machines/${m.id}`, action: "Open", tone: "bad" });
  for (const m of (mach ?? []).filter((x) => x.status !== "down" && x.next_service_on && x.next_service_on <= today)) attn.push({ tag: "Service due", title: `${m.code} ${m.name}, due ${m.next_service_on}`, href: `/mill/machines/${m.id}`, action: "Plan work" });
  for (const r of low) attn.push({ tag: "Low", title: `${r.name}: ${kg(r.kg)} left`, href: "/mill/raw-store", action: "View store" });
  // cost per bag today (D1): products whose margin fell under the owner's alert
  if (me.role === "owner" || (me.role === "accountant" && me.permissions.includes("mill"))) {
    const under = (await loadCost(sb, me.branch).catch(() => ({ rows: [] }))).rows.filter((r) => r.alert);
    if (under.length) attn.push({ tag: "Margin", title: under.length === 1 ? `${under[0].name}: margin ${under[0].margin?.pct}% is under ${under[0].thresholdPct}%` : `${under.length} products under the margin alert`, href: "/mill/cost", action: "See costs", tone: "bad" });
  }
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
          <p className="eyebrow">{branchTitle(me.branch, me.company.short_name)} · factory operations</p>
          <h1>{greeting(me.full_name, c.t)}</h1>
          <p className="muted small">Updated {now} · {pending ? `${pending} deliver${pending > 1 ? "ies" : "y"} at the gate` : "gate clear"}{down ? ` · ${down} machine${down > 1 ? "s" : ""} stopped` : ""}</p>
        </div>
        <nav className="seg" aria-label="View">
          {([["deliveries", "Intake"], ["batches", "Production"], ["machines", "Machines"]] as const).map(([k, l]) => (
            <Link key={k} href={`/?list=${k}`} className={list === k ? "on" : ""}>{l}</Link>
          ))}
        </nav>
      </div>


      <FactoryFlow steps={[
        { icon: "scale", label: "Gate", value: kg(receivedKg), note: pending ? `${pending} to decide` : "received today", href: "/mill/intake", warn: !!pending },
        { icon: "wheat", label: "Raw store", value: tonnes((raw ?? []).reduce((a, r) => a + Number(r.kg), 0)), note: low.length ? `${low.length} low` : "in store", href: "/mill/raw-store", warn: low.length > 0 },
        { icon: "factory", label: "Production", value: `${(batches ?? []).reduce((a, b) => a + b.bags_out, 0).toLocaleString("en-US")} bags`, note: "made today", href: "/mill/production" },
        { icon: "warehouse", label: "Finished bags", value: `${(fin ?? []).reduce((a, f) => a + Number(f.bags), 0).toLocaleString("en-US")} bags`, note: "ready at the mill", href: "/mill/stock" },
        { icon: "truck", label: "Trucks", value: `${(loaded ?? []).reduce((a, l) => a + Number(l.bags), 0).toLocaleString("en-US")} bags`, note: "sent this month", href: "/mill/cargo" },
        { icon: "receipt", label: "Sales", value: money || me.role === "sales_clerk" ? <Money minor={soldToday} currency={me.branch.currency} /> : "Kenya", note: "sold in Kenya today", href: "/orders" },
      ]} />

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
          <NeedsAttention items={attn} t={c.t} />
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
      <section className="section menu-cta">
        <div>
          <p className="eyebrow">Every screen</p>
          <h2 className="section-title">All mill modules are in the menu centre</h2>
          <p className="muted small" style={{ margin: 0 }}>Gate, store, production, machines, quality, trucks, safety and the office, grouped per department.</p>
        </div>
        <Link className="btn" href="/mill/center"><Icon name="grid" size={16} /> Open menu centre</Link>
      </section>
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

type Step = { icon: string; label: string; value: React.ReactNode; note: string; href: string; warn?: boolean };

/** The mill's value chain in one row: what came in, what is in store, what was made, what left on trucks, what was sold. */
function FactoryFlow({ steps }: { steps: Step[] }) {
  return (
    <section className="section">
      <p className="eyebrow">How the mill runs today</p>
      <ol className="flow">
        {steps.map((s) => (
          <li key={s.label}>
            <Link href={s.href} className={`flow-step ${s.warn ? "warn" : ""}`}>
              <span className="flow-icon"><Icon name={s.icon} size={20} /></span>
              <span className="flow-label">{s.label}</span>
              <b className="num">{s.value}</b>
              <small>{s.note}</small>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
