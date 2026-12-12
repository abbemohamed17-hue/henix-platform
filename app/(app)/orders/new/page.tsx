import { QtyInput } from "@/components/QtyInput";
import { SubmitButton } from "@/components/SubmitButton";
import { RequestKey } from "@/components/RequestKey";
import { Flash, Money, Shell } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { pname } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { createCustomer, createOrder } from "../actions";
import { CustomerFields } from "../../customers/fields";

export default async function NewOrder({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "sales_clerk"] });
  const { t, me } = c;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const [{ data: customers }, { data: stock }, { data: prices }] = await Promise.all([
    sb.from("customers").select("id, name, phone").eq("branch_id", me.branch.id).eq("is_walk_in", false).eq("is_active", true).order("name"),
    sb.from("stock_available").select("*").eq("branch_id", me.branch.id).order("name"),
    sb.from("current_prices").select("*").eq("branch_id", me.branch.id),
  ]);
  const sellable = (stock ?? []).filter((s) => prices?.some((p) => p.product_id === s.product_id));
  return (
    <Shell ctx={c} title={t("orders.new")} back="/orders">
      <Flash sp={sp} />
      <form action={createOrder} className="card">
        <RequestKey />
        <div className="field">
          <label>{t("orders.customer")}</label>
          <select name="customer_id" defaultValue={one(sp.customer)} required>
            <option value="" disabled>—</option>
            {(customers ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}{x.phone ? ` · ${x.phone}` : ""}</option>)}
          </select>
        </div>
        <label>{t("orders.lines")}</label>
        <p className="muted small" style={{ margin: "0 0 6px" }}>Bags, then price per bag. Leave the price empty for the list price, or type a lower price to give a discount.</p>
        <table>
          <tbody>
            {sellable.map((s) => {
              const price = prices!.find((p) => p.product_id === s.product_id)!;
              return (
                <tr key={s.product_id}>
                  <td>{pname(s, c.locale)}<div className="muted small"><Money minor={price.price_minor} currency={price.currency} /> · {t("stock.available")}: {s.available_bags}</div></td>
                  <td style={{ width: 150 }}>
                    <input type="hidden" name="product_id" value={s.product_id} />
                    <QtyInput name={`bags_${s.product_id}`} label={t("common.bags")} max={100000} />
                  </td>
                  <td style={{ width: 110 }}>
                    <input name={`price_${s.product_id}`} inputMode="decimal" placeholder={(Number(price.price_minor) / 100).toFixed(2)} aria-label="Price per bag (lower = discount)" title="Price per bag. Leave empty for the list price; lower = discount." />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="field" style={{ marginTop: 12 }}><label>{t("common.note")}</label><input name="note" /></div>
        <SubmitButton className="btn accent">{t("orders.create")}</SubmitButton>
      </form>
      <details className="card">
        <summary>{t("customers.add")}</summary>
        <form action={createCustomer} style={{ marginTop: 12 }}>
          <input type="hidden" name="then" value="order" />
          <input type="hidden" name="back" value="/orders/new" />
          <CustomerFields t={t} currency={me.branch.currency} />
          <SubmitButton className="btn secondary">{t("common.save")}</SubmitButton>
        </form>
      </details>
    </Shell>
  );
}
