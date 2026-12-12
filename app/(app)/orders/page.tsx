import Link from "next/link";
import { Flash, Shell, StatusBadge } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { fmtDateTime } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

const STATUSES = ["new", "confirmed", "loaded", "delivered", "paid", "cancelled"];

export default async function OrdersPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "sales_clerk", "storekeeper"], perm: "orders" });
  const { t, me } = c;
  const sp = await searchParams;
  const status = one(sp.status);
  const sb = await supabaseServer();
  let q = sb.from("orders").select("id, number, status, channel, ordered_at, sold_by_staff_id, customers(name)")
    .eq("branch_id", me.branch.id).order("ordered_at", { ascending: false }).limit(100);
  if (status) q = q.eq("status", status);
  else q = q.not("status", "in", "(paid,cancelled)");
  const [{ data: orders }, { data: avail }, { data: open }, { data: staff }] = await Promise.all([
    q,
    sb.from("stock_available").select("product_id, available_bags").eq("branch_id", me.branch.id),
    sb.from("order_lines").select("order_id, product_id, bags, orders!inner(status, branch_id)").eq("orders.status", "new").eq("orders.branch_id", me.branch.id),
    sb.from("staff_names").select("id, staff_no, full_name"),
  ]);
  const who = new Map((staff ?? []).map((s) => [s.id, s.staff_no]));
  // new orders that the free stock cannot cover right now
  const short = new Set((open ?? []).filter((l) => (avail?.find((a) => a.product_id === l.product_id)?.available_bags ?? 0) < l.bags).map((l) => l.order_id));
  return (
    <Shell ctx={c} title={t("orders.title")} back="/">
      <Flash sp={sp} />
      <div className="row" style={{ marginBottom: 12 }}>
        {["owner", "sales_clerk"].includes(me.role) && <Link className="btn" href="/orders/new">{t("orders.new")}</Link>}
        <form className="row">
          <select name="status" defaultValue={status} aria-label={t("common.status")}>
            <option value="">{t("orders.all")}</option>
            {STATUSES.map((s) => <option key={s} value={s}>{t(`status.${s}` as never)}</option>)}
          </select>
          <button className="btn secondary small" type="submit">{t("common.show")}</button>
        </form>
      </div>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>{t("orders.number")}</th><th>{t("orders.customer")}</th><th>{t("orders.channel")}</th><th>{t("orders.sold_by")}</th><th>{t("common.status")}</th></tr></thead>
          <tbody>
            {((orders ?? []) as any[]).map((o) => ( // eslint-disable-line @typescript-eslint/no-explicit-any
              <tr key={o.id}>
                <td><Link href={`/orders/${o.id}`}>{o.number}</Link><div className="muted small">{fmtDateTime(o.ordered_at)}</div></td>
                <td>{o.customers?.name}</td>
                <td><span className="badge">{t(`channel.${o.channel}` as never)}</span></td>
                <td className="small">{who.get(o.sold_by_staff_id)}</td>
                <td><StatusBadge status={o.status} t={t} />{short.has(o.id) && <div><span className="badge warn">⚠ {t("stock.low")}</span></div>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!orders?.length && <p className="muted">{t("common.none")}</p>}
      </div>
    </Shell>
  );
}
