import Link from "next/link";
import { Money, Shell } from "@/components/Shell";
import { fmtDateTime, pname } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

type Day = { day: string; received_bags: number; sold_bags: number; sales_minor: number; payments_minor: number; expenses_minor: number };
const sum = (rows: Day[], k: keyof Day) => rows.reduce((a, r) => a + Number(r[k]), 0);

export default async function Overview() {
  const c = await ctx({ roles: ["owner"] });
  const { t, me } = c;
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = today.slice(0, 8) + "01";
  const sb = await supabaseServer();
  const b = me.branch.id;
  const [{ data: days }, { data: stock }, { data: bal }, { data: waiting }, { data: changes }] = await Promise.all([
    sb.from("daily_overview").select("*").eq("branch_id", b).gte("day", monthStart),
    sb.from("stock_by_product").select("*").eq("branch_id", b),
    sb.from("customer_balances").select("balance_minor").eq("branch_id", b).gt("balance_minor", 0),
    sb.from("orders").select("id", { count: "exact", head: false }).eq("branch_id", b).eq("status", "new"),
    sb.from("audit_log").select("id, at, table_name, action").order("at", { ascending: false }).limit(8),
  ]);
  const month = (days ?? []) as Day[];
  const todayRows = month.filter((d) => d.day === today);
  const cur = me.branch.currency;
  const low = (stock ?? []).filter((s) => s.is_low);
  const owed = (bal ?? []).reduce((a, r) => a + Number(r.balance_minor), 0);
  const block = (label: string, rows: Day[]) => (
    <div className="card">
      <h2>{label}</h2>
      <div className="tiles">
        <div className="tile"><small>{t("overview.received")}</small><span className="big">{sum(rows, "received_bags")}</span></div>
        <div className="tile"><small>{t("overview.sold")}</small><span className="big">{sum(rows, "sold_bags")}</span></div>
        <div className="tile"><small>{t("overview.sales")}</small><span className="big"><Money minor={sum(rows, "sales_minor")} currency={cur} /></span></div>
        <div className="tile"><small>{t("overview.payments")}</small><span className="big"><Money minor={sum(rows, "payments_minor")} currency={cur} /></span></div>
        <div className="tile"><small>{t("overview.expenses")}</small><span className="big"><Money minor={sum(rows, "expenses_minor")} currency={cur} /></span></div>
      </div>
    </div>
  );
  return (
    <Shell ctx={c} title={t("overview.title")} back="/">
      <div className="tiles" style={{ marginBottom: 14 }}>
        <Link className="tile" href="/stock"><small>{t("overview.in_stock")}</small><span className="big">{(stock ?? []).reduce((a, s) => a + s.bags, 0)}</span></Link>
        <Link className="tile" href="/reports?r=balances"><small>{t("overview.owed")}</small><span className="big"><Money minor={owed} currency={cur} /></span></Link>
        <Link className="tile" href="/orders?status=new"><small>{t("overview.new_orders")}</small><span className="big">{waiting?.length ?? 0}</span></Link>
        <Link className="tile" href="/stock"><small>{t("overview.low")}</small><span className="big" style={low.length ? { color: "#7A3E06" } : undefined}>{low.length}</span></Link>
      </div>
      {low.length > 0 && <div className="notice warn">⚠ {t("stock.low")}: {low.map((s) => `${pname(s, c.locale)} (${s.bags})`).join(", ")}</div>}
      {block(t("overview.today"), todayRows)}
      {block(t("overview.month"), month)}
      <div className="card">
        <div className="row between"><h2>{t("changes.title")}</h2><Link href="/changes">→</Link></div>
        <table className="small"><tbody>
          {(changes ?? []).map((x) => <tr key={x.id}><td>{fmtDateTime(x.at)}</td><td>{x.table_name}</td><td>{x.action}</td></tr>)}
        </tbody></table>
      </div>
    </Shell>
  );
}
