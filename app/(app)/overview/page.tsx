import Link from "next/link";
import { Money, Shell } from "@/components/Shell";
import { MorningNotice } from "@/components/MorningNotice";
import { ProductArt } from "@/components/ProductArt";
import { fmtDateTime, pname , todayLocal } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

type Day = { day: string; received_bags: number; sold_bags: number; sales_minor: number; payments_minor: number; expenses_minor: number };
const sum = (rows: Day[], k: keyof Day) => rows.reduce((a, r) => a + Number(r[k]), 0);

export default async function Overview() {
  const c = await ctx({ roles: ["owner"] });
  const { t, me } = c;
  const today = todayLocal();
  const monthStart = today.slice(0, 8) + "01";
  const sb = await supabaseServer();
  const b = me.branch.id;
  const [{ data: days }, { data: stock }, { data: bal }, { data: waiting }, { data: changes }, { data: byProduct }, { data: byChannel }, { data: todo }] = await Promise.all([
    sb.from("daily_overview").select("*").eq("branch_id", b).gte("day", monthStart),
    sb.from("stock_by_product").select("*").eq("branch_id", b),
    sb.from("customer_balances").select("balance_minor").eq("branch_id", b).gt("balance_minor", 0),
    sb.from("orders").select("id", { count: "exact", head: false }).eq("branch_id", b).eq("status", "new"),
    sb.from("audit_log").select("id, at, table_name, action").order("at", { ascending: false }).limit(8),
    sb.from("sales_by_product").select("product_id, product_name, bag_size_kg, bags, total_minor").eq("branch_id", b).gte("day", monthStart),
    sb.from("sales_by_channel").select("channel, orders, total_minor").eq("branch_id", b).gte("day", monthStart),
    sb.from("orders").select("id, number, status, channel, customers(name)").eq("branch_id", b).in("status", ["new", "confirmed"]).order("ordered_at").limit(8),
  ]);
  // sum the per-day rows into one row per product / channel
  const top = Object.values((byProduct ?? []).reduce<Record<string, { name: string; kg: number; bags: number; total: number }>>((a, r) => {
    const x = (a[r.product_id] ??= { name: r.product_name, kg: Number(r.bag_size_kg), bags: 0, total: 0 });
    x.bags += Number(r.bags); x.total += Number(r.total_minor); return a;
  }, {})).sort((x, y) => y.total - x.total).slice(0, 6);
  const maxTop = Math.max(1, ...top.map((x) => x.total));
  const channels = Object.entries((byChannel ?? []).reduce<Record<string, { orders: number; total: number }>>((a, r) => {
    const x = (a[r.channel] ??= { orders: 0, total: 0 }); x.orders += Number(r.orders); x.total += Number(r.total_minor); return a;
  }, {}));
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
      <MorningNotice c={c} />
      <div className="tiles" style={{ marginBottom: 14 }}>
        <Link className="tile" href="/stock"><small>{t("overview.in_stock")}</small><span className="big">{(stock ?? []).reduce((a, s) => a + s.bags, 0)}</span></Link>
        <Link className="tile" href="/reports?r=balances"><small>{t("overview.owed")}</small><span className="big"><Money minor={owed} currency={cur} /></span></Link>
        <Link className="tile" href="/orders?status=new"><small>{t("overview.new_orders")}</small><span className="big">{waiting?.length ?? 0}</span></Link>
        <Link className="tile" href="/stock"><small>{t("overview.low")}</small><span className="big" style={low.length ? { color: "#7A3E06" } : undefined}>{low.length}</span></Link>
      </div>
      {low.length > 0 && <div className="notice warn">⚠ {t("stock.low")}: {low.map((s) => `${pname(s, c.locale)} (${s.bags})`).join(", ")}</div>}
      {block(t("overview.today"), todayRows)}
      <div className="card">
        <h2>{t("overview.top_products")}</h2>
        {top.length === 0 && <p className="muted">{t("overview.nothing")}</p>}
        {top.map((x) => (
          <div className="bar-row" key={x.name}>
            <ProductArt name={x.name} kg={x.kg} size={36} />
            <div>
              <div className="row between small"><b>{x.name}</b><span>{x.bags} {t("common.bags")} · <Money minor={x.total} currency={cur} /></span></div>
              <div className="bar" style={{ width: `${Math.max(4, (x.total / maxTop) * 100)}%` }} />
            </div>
          </div>
        ))}
      </div>
      <div className="card">
        <div className="row between"><h2>{t("overview.orders_todo")}</h2><Link href="/orders">→</Link></div>
        {(todo ?? []).length === 0 && <p className="muted">{t("overview.nothing")}</p>}
        <table className="small"><tbody>
          {(todo ?? []).map((o) => (
            <tr key={o.id}>
              <td><Link href={`/orders/${o.id}`}>{o.number}</Link></td>
              <td>{(o.customers as unknown as { name: string } | null)?.name}</td>
              <td>{o.channel}</td>
              <td><span className={o.status === "new" ? "badge warn" : "badge ok"}>{o.status}</span></td>
            </tr>
          ))}
        </tbody></table>
      </div>
      {channels.length > 0 && (
        <div className="card">
          <h2>{t("overview.by_channel")}</h2>
          <div className="tiles">
            {channels.map(([ch, v]) => (
              <div className="tile" key={ch}><small>{ch} · {v.orders}</small><span className="big"><Money minor={v.total} currency={cur} /></span></div>
            ))}
          </div>
        </div>
      )}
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
