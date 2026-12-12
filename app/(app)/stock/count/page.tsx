import { Flash, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { fmtDate, pname } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { postCount } from "./actions";

export default async function CountPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper"] });
  const { t, me } = c;
  const sb = await supabaseServer();
  const [{ data: stock }, { data: lots }, { data: counts }] = await Promise.all([
    sb.from("stock_by_product").select("*").eq("branch_id", me.branch.id).order("name"),
    sb.from("stock_by_lot").select("*").eq("branch_id", me.branch.id).gt("bags", 0).order("received_on"),
    sb.from("stock_counts").select("*, products(name, name_so), finished_lots(lot_no)").eq("branch_id", me.branch.id)
      .order("created_at", { ascending: false }).limit(15),
  ]);
  return (
    <Shell ctx={c} title={t("stock.count_title")} back="/stock">
      <Flash sp={await searchParams} />
      <div className="card">
        <form action={postCount}>
          <div className="field">
            <label>{t("common.product")} / {t("stock.lot")}</label>
            <select name="target" required>
              {(stock ?? []).map((s) => (
                <optgroup key={s.product_id} label={`${pname(s, c.locale)} (${s.bags})`}>
                  <option value={`${s.product_id}|`}>{pname(s, c.locale)} · {t("stock.whole_product")}</option>
                  {(lots ?? []).filter((l) => l.product_id === s.product_id).map((l) => (
                    <option key={l.lot_id} value={`${s.product_id}|${l.lot_id}`}>{l.lot_no} ({l.bags})</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <div className="form-grid">
            <div className="field"><label>{t("stock.counted")}</label><input name="counted" inputMode="numeric" required /></div>
            <div className="field"><label>{t("common.note")}</label><input name="note" /></div>
          </div>
          <button className="btn accent" type="submit">{t("stock.post_count")}</button>
        </form>
      </div>
      <div className="card table-wrap">
        <table className="small">
          <thead><tr><th>{t("common.date")}</th><th>{t("common.product")}</th><th>{t("stock.lot")}</th><th className="right">{t("stock.counted")}</th><th className="right">{t("receipt.difference")}</th></tr></thead>
          <tbody>
            {(counts ?? []).map((x) => (
              <tr key={x.id}>
                <td>{fmtDate(x.counted_on)}</td><td>{pname(x.products, c.locale)}</td><td>{x.finished_lots?.lot_no ?? "-"}</td>
                <td className="right">{x.counted_bags}</td>
                <td className="right">{x.system_bags === null ? "" : x.counted_bags - x.system_bags}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
