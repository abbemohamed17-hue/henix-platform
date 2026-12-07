import Link from "next/link";
import { MillHome } from "@/components/MillDemo";
import { ProductShowcase } from "@/components/ProductShowcase";
import { demoEnabled } from "@/lib/demo";
import { Money, Shell } from "@/components/Shell";
import { menuFor } from "@/lib/menu";
import { ctx, type Ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

/** Today's numbers for the owner and the sales clerk. */
async function TodayStrip({ c }: { c: Ctx }) {
  const sb = await supabaseServer();
  const b = c.me.branch.id;
  const today = new Date().toISOString().slice(0, 10);
  const [{ data: day }, { count: waiting }, { count: ready }, { data: stock }] = await Promise.all([
    sb.from("daily_overview").select("*").eq("branch_id", b).eq("day", today).maybeSingle(),
    sb.from("orders").select("id", { count: "exact", head: true }).eq("branch_id", b).eq("status", "new"),
    sb.from("orders").select("id", { count: "exact", head: true }).eq("branch_id", b).eq("status", "confirmed"),
    sb.from("stock_by_product").select("bags").eq("branch_id", b),
  ]);
  const cur = c.me.branch.currency;
  const t = c.t;
  const owner = c.me.role === "owner";
  return (
    <div className="kpis">
      {owner && <Link className="kpi" href="/overview"><small>{t("home.sales_today")}</small><b><Money minor={day?.sales_minor ?? 0} currency={cur} /></b></Link>}
      {owner && <Link className="kpi" href="/money"><small>{t("home.money_today")}</small><b><Money minor={day?.payments_minor ?? 0} currency={cur} /></b></Link>}
      <Link className="kpi" href="/orders"><small>{t("home.bags_today")}</small><b>{day?.sold_bags ?? 0}</b></Link>
      <Link className="kpi" href="/orders?status=new"><small>{t("home.waiting")}</small><b>{waiting ?? 0}</b></Link>
      <Link className="kpi" href="/orders?status=confirmed"><small>{t("home.to_dispatch")}</small><b>{ready ?? 0}</b></Link>
      <Link className="kpi" href="/stock"><small>{t("home.stock_total")}</small><b>{(stock ?? []).reduce((a, s) => a + Number(s.bags), 0)}</b></Link>
    </div>
  );
}

export default async function Home() {
  const c = await ctx();
  const items = menuFor(c.me);
  const staff = c.me.role !== "accountant";
  if (c.me.branch.kind === "mill") {
    return (
      <Shell ctx={c} title={c.t("home.ops", { branch: c.me.branch.name })}>
        {demoEnabled() ? <MillHome /> : <div className="notice info">The Ngong mill portal comes in phase 5.</div>}
      </Shell>
    );
  }
  return (
    <Shell ctx={c} title={staff ? c.t("home.ops", { branch: c.me.branch.name }) : c.t("common.home")}>
      {c.me.role === "accountant" && <div className="notice info">{c.t("common.read_only")}</div>}
      {(c.me.role === "owner" || c.me.role === "sales_clerk") && <TodayStrip c={c} />}
      {staff && <ProductShowcase c={c} />}
      {staff && <h2>{c.t("home.shortcuts")}</h2>}
      <div className="tiles" style={{ marginBottom: 14 }}>
        {items.map((m) => (
          <Link key={m.href + m.key} href={m.href} className="tile">
            <span>{c.t(m.key)}</span>
            <small>→</small>
          </Link>
        ))}
      </div>
    </Shell>
  );
}
