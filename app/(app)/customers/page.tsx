import Link from "next/link";
import { Flash, Money, Shell } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { createCustomer } from "../orders/actions";
import { CustomerFields } from "./fields";

export default async function CustomersPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "sales_clerk"], perm: "customer_balances" });
  const { t, me } = c;
  const sp = await searchParams;
  const q = one(sp.q);
  const sb = await supabaseServer();
  let query = sb.from("customer_balances").select("*").eq("branch_id", me.branch.id).order("name").limit(200);
  if (q) query = query.or(`name.ilike.%${q.replace(/[%,()]/g, "")}%,phone.ilike.%${q.replace(/[%,()]/g, "")}%`);
  const [{ data }, { data: waiting }] = await Promise.all([
    query,
    sb.from("customers").select("id, name, phone, registered_at, link_requested_at, whatsapp_confirmed_at")
      .eq("branch_id", me.branch.id).or("link_requested_at.not.is.null,and(registered_at.not.is.null,whatsapp_confirmed_at.is.null)")
      .order("created_at", { ascending: false }).limit(20),
  ]);
  return (
    <Shell ctx={c} title={t("menu.customers")} back="/">
      <Flash sp={sp} />
      {me.role !== "accountant" && !!waiting?.length && (
        <div className="card">
          <h2>WhatsApp: needs you</h2>
          <p className="small muted">New sign-ups to check, and customers who asked for their page link.</p>
          <table className="small"><tbody>
            {waiting.map((w) => (
              <tr key={w.id}><td><Link href={`/customers/${w.id}#page`}>{w.name}</Link></td><td>{w.phone}</td>
                <td>{w.link_requested_at ? <span className="badge warn">Send their page</span> : <span className="badge">New sign-up · confirm WhatsApp</span>}</td></tr>
            ))}
          </tbody></table>
        </div>
      )}
      <form className="row" style={{ marginBottom: 12 }}>
        <input name="q" defaultValue={q} placeholder={t("common.search")} style={{ flex: 1 }} />
        <button className="btn secondary" type="submit">{t("common.search")}</button>
      </form>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>{t("common.name")}</th><th>{t("common.phone")}</th><th>{t("customers.location")}</th><th className="right">{t("customers.balance")}</th></tr></thead>
          <tbody>
            {(data ?? []).map((x) => (
              <tr key={x.customer_id}>
                <td><Link href={`/customers/${x.customer_id}`}>{x.name}</Link></td>
                <td>{x.phone}</td><td>{x.location}</td>
                <td className="right">{Number(x.balance_minor) > 0 ? <b><Money minor={x.balance_minor} currency={x.currency} /></b> : <span className="muted"><Money minor={x.balance_minor} currency={x.currency} /></span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data?.length && <p className="muted">{t("common.none")}</p>}
      </div>
      {me.role !== "accountant" && (
        <div className="card">
          <h2>{t("customers.add")}</h2>
          <form action={createCustomer}>
            <CustomerFields t={t} currency={me.branch.currency} />
            <button className="btn" type="submit">{t("common.save")}</button>
          </form>
        </div>
      )}
    </Shell>
  );
}
