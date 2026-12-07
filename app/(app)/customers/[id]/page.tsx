import Link from "next/link";
import { notFound } from "next/navigation";
import { PaymentForm } from "@/components/PaymentForm";
import { Flash, Money, Shell, StatusBadge } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { WaSend } from "@/components/WaSend";
import { appUrl, fmtDate } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { shareLink } from "../../links/actions";
import { updateCustomer } from "../../orders/actions";
import { CustomerFields } from "../fields";
import { closePageRequest, confirmWhatsapp, makeCustomerPage } from "../page-actions";

export default async function CustomerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "sales_clerk"], perm: "customer_balances" });
  const { t, me } = c;
  const { id } = await params;
  const sb = await supabaseServer();
  const [{ data: cust }, { data: page }, { data: bal }, { data: orders }, { data: invoices }, { data: payments }] = await Promise.all([
    sb.from("customers").select("*").eq("id", id).maybeSingle(),
    sb.from("customer_pages").select("token, trusted").eq("customer_id", id).maybeSingle(),
    sb.from("customer_balances").select("*").eq("customer_id", id).maybeSingle(),
    sb.from("orders").select("id, number, status, channel, ordered_at").eq("customer_id", id).order("ordered_at", { ascending: false }).limit(30),
    sb.from("invoice_status").select("*").eq("customer_id", id).order("issued_on", { ascending: false }),
    sb.from("customer_payments").select("*").eq("customer_id", id).order("paid_on", { ascending: false }).limit(30),
  ]);
  if (!cust) notFound();
  const write = me.role !== "accountant";
  const cur = bal?.currency ?? me.branch.currency;
  return (
    <Shell ctx={c} title={cust.name} back="/customers">
      <Flash sp={await searchParams} />
      <div className="card row between">
        <div>
          <div className="muted small">{cust.phone} · {cust.location}</div>
          <div>{t("customers.balance")}: <b><Money minor={bal?.balance_minor ?? 0} currency={cur} /></b>
            {cust.credit_limit_minor != null && <span className="muted small"> / {t("customers.credit_limit")} <Money minor={cust.credit_limit_minor} currency={cur} /></span>}</div>
        </div>
        {write && !cust.is_walk_in && (
          <div className="row">
            <Link className="btn" href={`/orders/new?customer=${cust.id}`}>{t("orders.new")}</Link>
            <form action={shareLink}><input type="hidden" name="customer_id" value={cust.id} />
              <button className="btn accent" type="submit">{t("links.share")}</button></form>
          </div>
        )}
      </div>
      <div className="two">
        <div className="card table-wrap">
          <h2>{t("menu.orders")}</h2>
          <table className="small"><tbody>
            {(orders ?? []).map((o) => (
              <tr key={o.id}><td><Link href={`/orders/${o.id}`}>{o.number}</Link></td><td>{fmtDate(o.ordered_at)}</td><td><StatusBadge status={o.status} t={t} /></td></tr>
            ))}
          </tbody></table>
        </div>
        <div className="card table-wrap">
          <h2>{t("money.invoices")}</h2>
          <table className="small"><tbody>
            {(invoices ?? []).map((i) => (
              <tr key={i.invoice_id}>
                <td><a href={`/api/pdf/invoice/${i.invoice_id}`} target="_blank">{i.number}</a></td><td>{fmtDate(i.issued_on)}</td>
                <td className="right"><Money minor={i.total_minor} currency={i.currency} /></td>
                <td>{Number(i.open_minor) > 0 ? <span className="badge warn">{t("invoice.open")} <Money minor={i.open_minor} currency={i.currency} /></span> : <span className="badge ok">{t("invoice.paid")}</span>}</td>
              </tr>
            ))}
          </tbody></table>
        </div>
      </div>
      <div className="card table-wrap">
        <h2>{t("money.payments")}</h2>
        <table className="small"><tbody>
          {(payments ?? []).map((p) => (
            <tr key={p.id}><td>{p.number}</td><td>{fmtDate(p.paid_on)}</td><td>{t(`method.${p.method}` as never)}</td><td>{p.reference}</td><td className="right"><Money minor={p.amount_minor} currency={p.currency} /></td></tr>
          ))}
        </tbody></table>
        {write && <div style={{ marginTop: 12 }}><PaymentForm t={t} customerId={cust.id} invoices={invoices ?? []} backTo={`/customers/${cust.id}`} currency={cur} /></div>}
      </div>
      {write && !cust.is_walk_in && (
        <div className="card" id="page">
          <h2>Customer page and WhatsApp</h2>
          <div className="row" style={{ gap: 6, marginBottom: 8 }}>
            {cust.registered_at && <span className="badge ok">Signed up {fmtDate(cust.registered_at)}</span>}
            {cust.whatsapp_confirmed_at ? <span className="badge ok">✓ WhatsApp confirmed</span> : <span className="badge warn">WhatsApp not confirmed</span>}
            {cust.link_requested_at && <span className="badge warn">Asked for their page {fmtDate(cust.link_requested_at)}</span>}
          </div>
          {page ? (
            <>
              <p className="small">The customer orders and follows orders here. Only send it to their own WhatsApp.</p>
              {!page.trusted && <p className="small muted">Signed up on the form: the page shows only orders made on it. When you confirm the WhatsApp number below, the link is replaced and shows all their orders; then send the new link.</p>}
              <WaSend phone={cust.phone} label="Send page on WhatsApp"
                text={`Hello ${cust.name}, this is your Henix ${me.branch.name} page. Order feed and follow your orders here: ${appUrl()}/c/${page.token}`} />
              {cust.link_requested_at && (
                <form action={closePageRequest} style={{ marginTop: 8 }}><input type="hidden" name="customer_id" value={cust.id} />
                  <button className="btn small" type="submit">Page sent, mark request done</button></form>
              )}
              <form action={makeCustomerPage} style={{ marginTop: 8 }}><input type="hidden" name="customer_id" value={cust.id} /><input type="hidden" name="renew" value="1" />
                <button className="btn small secondary" type="submit">Make a new link (stops the old one)</button></form>
            </>
          ) : (
            <form action={makeCustomerPage}><input type="hidden" name="customer_id" value={cust.id} />
              <button className="btn accent" type="submit">Make customer page</button></form>
          )}
          <form action={confirmWhatsapp} style={{ marginTop: 8 }}><input type="hidden" name="customer_id" value={cust.id} />
            <input type="hidden" name="ok" value={cust.whatsapp_confirmed_at ? "0" : "1"} />
            <button className="btn small secondary" type="submit">{cust.whatsapp_confirmed_at ? "Remove WhatsApp confirmation" : "I got a WhatsApp message from this number"}</button></form>
        </div>
      )}
      {write && !cust.is_walk_in && (
        <div className="card">
          <form action={updateCustomer}>
            <input type="hidden" name="id" value={cust.id} />
            <CustomerFields t={t} currency={cur} c={cust} />
            <button className="btn secondary" type="submit">{t("common.save")}</button>
          </form>
        </div>
      )}
    </Shell>
  );
}
