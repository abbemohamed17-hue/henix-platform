import Link from "next/link";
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

export async function MillLiveHome({ c }: { c: Ctx }) {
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
  return (
    <>
      <section className="hello">
        <p className="eyebrow">{me.branch.name} control centre</p>
        <h1>{greeting(me.full_name)}</h1>
      </section>
      <div className="stats">
        <Link className="stat" href="/mill/intake"><small>Received today</small><b>{kg((today_d ?? []).reduce((a, d) => a + d.net_kg, 0))}</b></Link>
        <Link className="stat" href="/mill/intake?show=pending"><small>Deliveries to decide</small><b>{pending ?? 0}</b></Link>
        <Link className="stat" href="/mill/raw-store"><small>Raw material in store</small><b>{tonnes((raw ?? []).reduce((a, r) => a + Number(r.kg), 0))}</b></Link>
        <Link className="stat" href="/mill/production"><small>Bags produced today</small><b>{(batches ?? []).reduce((a, b) => a + b.bags_out, 0).toLocaleString("en-US")}</b></Link>
        {(money || me.role === "sales_clerk") && <Link className="stat" href="/money?tab=invoices"><small>Sold in Kenya today</small><b><Money minor={(sold ?? []).filter((x) => !x.is_void).reduce((a, x) => a + Number(x.total_minor), 0)} currency={me.branch.currency} /></b></Link>}
        {money && <Link className="stat" href="/mill/suppliers"><small>Owed to suppliers</small><b><Money minor={(owed ?? []).reduce((a, o) => a + Number(o.owed_minor), 0)} currency={me.branch.currency} /></b></Link>}
      </div>
      <NeedsAttention items={attn} />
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
