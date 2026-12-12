import Link from "next/link";
import { Flash, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { fmtDate, pname } from "@/lib/format";
import { daysLeft } from "@/lib/mill-plan";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

export default async function StockPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper", "sales_clerk"], perm: "stock" });
  const { t, me } = c;
  const sb = await supabaseServer();
  const [{ data: stock }, { data: lots }, { data: sold }] = await Promise.all([
    sb.from("stock_available").select("*").eq("branch_id", me.branch.id).order("name"),
    sb.from("stock_by_lot").select("*").eq("branch_id", me.branch.id).gt("bags", 0).order("received_on").order("lot_no"),
    sb.rpc("product_sold_recent", { p_branch: me.branch.id, p_days: 30 }),
  ]);
  // days left at the average of the bags sent out in the last 30 days
  const sold30 = new Map(((sold ?? []) as { product_id: string; bags: number }[]).map((x) => [x.product_id, Number(x.bags)]));
  const low = (stock ?? []).filter((s) => s.is_low);
  const { data: heldRows } = await sb.rpc("blocked_lots", { p_branch: me.branch.id });
  const held = new Set(((heldRows ?? []) as unknown as (string | { blocked_lots: string })[]).map((x) => (typeof x === "string" ? x : x.blocked_lots)));
  return (
    <Shell ctx={c} title={t("stock.title")} back="/">
      <Flash sp={await searchParams} />
      {low.length > 0 && (
        <div className="notice warn">⚠ {t("stock.low")}: {low.map((s) => pname(s, c.locale)).join(", ")}</div>
      )}
      {["owner", "storekeeper"].includes(me.role) && (
        <div className="row" style={{ marginBottom: 14 }}>
          <Link className="btn" href="/stock/opening">{t("stock.add")}</Link>
          <Link className="btn secondary" href="/stock/count">{t("menu.count")}</Link>
        </div>
      )}
      {(stock ?? []).map((s) => {
        const mine = (lots ?? []).filter((l) => l.product_id === s.product_id);
        return (
          <div className="card" key={s.product_id}>
            <div className="row between">
              <h3 style={{ margin: 0 }}>{pname(s, c.locale)}</h3>
              <div className="right">
                <span className="big" style={{ fontSize: "1.4rem", fontWeight: 800 }}>{s.bags}</span> <span className="muted small">{t("common.bags")}</span>
                {s.is_low && <div><span className="badge warn">⚠ {t("stock.low")}</span></div>}
              </div>
            </div>
            <div className="small muted">
              {t("stock.reserved")}: {s.reserved_bags} · {t("stock.available")}: <b>{s.available_bags}</b>{s.held_bags > 0 && <> · <span className="badge warn">{t("stock.on_hold_n", { n: s.held_bags })}</span></>} · {t("products.reorder")}: {s.reorder_level_bags}
              {" · "}{t("stock.days_left")}: {(() => { const d = daysLeft(s.bags, sold30.get(s.product_id) ?? 0, 30); return d === null ? "—" : <b className={d < 7 ? "warn" : undefined}>{d}</b>; })()}
            </div>
            {mine.length > 0 && (
              <table className="small" style={{ marginTop: 8 }}>
                <thead><tr><th>{t("stock.lot")}</th><th>{t("receipt.batch")}</th><th>{t("receipt.received_on")}</th><th className="right">{t("common.bags")}</th></tr></thead>
                <tbody>
                  {mine.map((l) => (
                    <tr key={l.lot_id}><td><Link href={`/lots/${l.lot_id}`}>{l.lot_no}</Link>{held.has(l.lot_id) && <> <span className="badge warn">{t("stock.on_hold")}</span></>}</td><td>{l.batch_no}</td><td>{fmtDate(l.received_on)}</td><td className="right">{l.bags}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        );
      })}
    </Shell>
  );
}
