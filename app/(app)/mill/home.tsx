import Link from "next/link";
import { Money } from "@/components/Shell";
import { demoEnabled } from "@/lib/demo";
import { SECTIONS } from "@/lib/demo-mill";
import { menuFor } from "@/lib/menu";
import { kg, tonnes } from "@/lib/mill";
import type { Ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

// Screens that are now real; the rest of the demo sections stay as sample data.
const REAL = new Set(["suppliers", "intake", "raw-store", "recipes", "production", "machines", "stock", "cargo", "sales", "invoices", "expenses"]);

export async function MillLiveHome({ c }: { c: Ctx }) {
  const { me, t } = c;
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
  const demo = demoEnabled() ? SECTIONS.filter((s) => !REAL.has(s.key)) : [];
  return (
    <>
      <div className="kpis">
        <Link className="kpi" href="/mill/intake"><small>Received today</small><b>{kg((today_d ?? []).reduce((a, d) => a + d.net_kg, 0))}</b></Link>
        <Link className="kpi" href="/mill/intake?show=pending"><small>Deliveries to decide</small><b>{pending ?? 0}</b></Link>
        <Link className="kpi" href="/mill/raw-store"><small>Raw material in store</small><b>{tonnes((raw ?? []).reduce((a, r) => a + Number(r.kg), 0))}</b></Link>
        <Link className="kpi" href="/mill/production"><small>Bags produced today</small><b>{(batches ?? []).reduce((a, b) => a + b.bags_out, 0).toLocaleString("en-US")}</b></Link>
        {(money || me.role === "sales_clerk") && <Link className="kpi" href="/money?tab=invoices"><small>Sold in Kenya today</small><b><Money minor={(sold ?? []).filter((x) => !x.is_void).reduce((a, x) => a + Number(x.total_minor), 0)} currency={me.branch.currency} /></b></Link>}
        {money && <Link className="kpi" href="/mill/suppliers"><small>Owed to suppliers</small><b><Money minor={(owed ?? []).reduce((a, o) => a + Number(o.owed_minor), 0)} currency={me.branch.currency} /></b></Link>}
      </div>
      {low.map((r) => <div key={r.name} className="notice warn">⚠ {r.name} is low: {kg(r.kg)} left.</div>)}
      <h2>Mill</h2>
      <div className="tiles" style={{ marginBottom: 14 }}>
        {menuFor(me).map((m) => <Link key={m.href} href={m.href} className="tile"><span>{t(m.key)}</span><small>→</small></Link>)}
      </div>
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
