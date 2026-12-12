import { creditLabels } from "@/lib/credit";
import { loadTerms } from "@/lib/credit-server";
import { OrderLines } from "./OrderLines";
import { SubmitButton } from "@/components/SubmitButton";
import { RequestKey } from "@/components/RequestKey";
import { Flash, Shell } from "@/components/Shell";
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
  const [{ data: customers }, { data: stock }, { data: prices }, terms] = await Promise.all([
    sb.from("customers").select("id, name, phone").eq("branch_id", me.branch.id).eq("is_walk_in", false).eq("is_active", true).order("name"),
    sb.from("stock_available").select("*").eq("branch_id", me.branch.id).order("name"),
    sb.from("current_prices").select("*").eq("branch_id", me.branch.id),
    loadTerms(sb, me.branch.id),
  ]);
  const sellable = (stock ?? []).filter((s) => prices?.some((p) => p.product_id === s.product_id));
  return (
    <Shell ctx={c} title={t("orders.new")} back="/orders">
      <Flash sp={sp} />
      <form action={createOrder} className="card">
        <RequestKey />
        <OrderLines products={sellable.map((x) => {
            const pr = prices!.find((p) => p.product_id === x.product_id)!;
            return { id: x.product_id, name: pname(x, c.locale), price_minor: Number(pr.price_minor), currency: pr.currency, available: x.available_bags };
          })} customers={customers ?? []} initialCustomer={one(sp.customer)} terms={terms} isOwner={me.role === "owner"}
          labels={{ customer: t("orders.customer"), bags: t("common.bags"), available: t("stock.available"), total: t("common.total"), credit: creditLabels(t) }} />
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
