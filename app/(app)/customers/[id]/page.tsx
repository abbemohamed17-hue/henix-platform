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
import { CrmContactForm } from "@/components/CrmContactForm";
import { callReasons, KIND_LABEL, messagesFor, OUTCOME_LABEL, SOURCES, STAGES, type CrmRow } from "@/lib/crm";
import { CrmMessage } from "@/components/CrmMessage";
import { finishFollowUp, setStage, updateCrmDetails } from "../../crm/actions";
import { todayLocal } from "@/lib/format";

import { CreditBar } from "@/components/CreditNotice";
import { loadTerms } from "@/lib/credit-server";
import { setCustomerList } from "../../price-lists/actions";
import { closePageRequest, confirmWhatsapp, makeCustomerPage, setReseller } from "../page-actions";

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
  const crmOn = c.me.role !== "accountant";
  const [{ data: crmRow }, { data: contacts }, { data: staffList }] = crmOn ? await Promise.all([
    sb.from("customer_crm").select("*").eq("customer_id", id).maybeSingle(),
    sb.from("customer_contacts").select("id, kind, outcome, body, follow_up_on, follow_up_done_at, created_at").eq("customer_id", id).order("created_at", { ascending: false }).limit(30),
    sb.from("staff_names").select("id, full_name").eq("branch_id", me.branch.id).order("full_name"),
  ]) : [{ data: null }, { data: null }, { data: null }];
  const crm = crmRow as CrmRow | null;
  if (!cust) notFound();
  // credit bar and price list: owner and sales clerk only (the accountant reads balances only)
  const term = crmOn && !cust.is_walk_in ? (await loadTerms(sb, cust.branch_id, cust.id))[cust.id] : undefined;
  const { data: priceLists } = me.role === "owner" && !cust.is_walk_in
    ? await sb.from("price_lists").select("id, name").eq("branch_id", cust.branch_id).eq("is_active", true).order("name")
    : { data: [] as { id: string; name: string }[] };
  const write = me.role !== "accountant";
  const cur = bal?.currency ?? me.branch.currency;
  return (
    <Shell ctx={c} title={cust.name} back="/customers">
      <Flash sp={await searchParams} />
      <div className="card row between">
        <div>
          <div className="muted small">{cust.phone} · {cust.location}{cust.area ? ` · ${cust.area}` : ""}</div>
          <div>{t("customers.balance")}: <b><Money minor={bal?.balance_minor ?? 0} currency={cur} /></b>
            {cust.credit_limit_minor != null && <span className="muted small"> / {t("customers.credit_limit")} <Money minor={cust.credit_limit_minor} currency={cur} /></span>}</div>
          {term && <div style={{ marginTop: 6, maxWidth: 360 }}><CreditBar n={term.credit} currency={cur} /></div>}
          {term && <div className="small" style={{ marginTop: 4 }}>{t("prices.list")}: <b>{term.listName ?? t("prices.normal")}</b></div>}
          {me.role === "owner" && !cust.is_walk_in && (
            <form action={setCustomerList} className="row" style={{ gap: 6, marginTop: 6 }}>
              <input type="hidden" name="customer_id" value={cust.id} />
              <select name="price_list_id" defaultValue={cust.price_list_id ?? ""} aria-label={t("prices.list")}>
                <option value="">{t("prices.normal")}</option>
                {(priceLists ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
              <button className="btn small secondary" type="submit">{t("common.save")}</button>
            </form>
          )}
        </div>
        {write && !cust.is_walk_in && (
          <div className="row">
            <Link className="btn" href={`/orders/new?customer=${cust.id}`}>{t("orders.new")}</Link>
            <form action={shareLink}><input type="hidden" name="customer_id" value={cust.id} />
              <button className="btn accent" type="submit">{t("links.share")}</button></form>
          </div>
        )}
      </div>
      {crmOn && crm && !cust.is_walk_in && (
        <div className="card" id="crm">
          <div className="row between"><h2>Follow-up</h2>
            <Link className="btn small secondary" href={`/quotes?new=1&customer=${cust.id}`}>Send a quote</Link></div>
          <div className="small muted" style={{ marginBottom: 6 }}>
            {crm.orders_count} order{crm.orders_count === 1 ? "" : "s"}
            {crm.last_order_at && <> · last {fmtDate(crm.last_order_at)} ({crm.days_since_last_order} days ago)</>}
            {crm.orders_count >= 2 && <> · orders every ~{crm.usual_gap_days} days</>}
            {crm.usual_bags ? <> · usually {crm.usual_bags} bags</> : null}
            {crm.next_order_due_on && <> · next order due {fmtDate(crm.next_order_due_on)}</>}
            {crm.bags_90d > 0 && <> · {crm.bags_90d} bags in 90 days</>}
          </div>
          <div className="row" style={{ gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
            {callReasons(crm, todayLocal()).map((x) => <span key={x.kind} className="badge warn">{x.text}</span>)}
          </div>
          <details open style={{ marginBottom: 10 }}>
            <summary><b>✍️ Write message</b></summary>
            <div style={{ marginTop: 8 }}><CrmMessage customerId={cust.id} phone={cust.phone} email={crm.email} messages={messagesFor(crm, me.branch.name)} /></div>
          </details>
          <details style={{ marginBottom: 10 }}>
            <summary><b>🏷️ Stage, company, email, salesperson</b>
              <span className="muted small"> · {STAGES.find((x) => x.key === crm.stage)?.label}{crm.company && <> · {crm.company}</>}{crm.assigned_name && <> · 👤 {crm.assigned_name}</>}</span></summary>
            <form action={setStage} className="row" style={{ gap: 6, flexWrap: "wrap", margin: "8px 0" }}>
              <input type="hidden" name="customer_id" value={cust.id} />
              <input type="hidden" name="back" value={`/customers/${cust.id}`} />
              <select name="stage" defaultValue={crm.stage}>{STAGES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select>
              <input name="lost_reason" defaultValue={crm.lost_reason ?? ""} placeholder="If lost: why?" maxLength={300} />
              <button className="btn small secondary" type="submit">Save stage</button>
            </form>
            <form action={updateCrmDetails} className="form-grid">
              <input type="hidden" name="customer_id" value={cust.id} />
              <div className="field"><label>Company / farm</label><input name="company" defaultValue={crm.company ?? ""} maxLength={120} /></div>
              <div className="field"><label>Contact person</label><input name="contact_person" defaultValue={crm.contact_person ?? ""} maxLength={120} /></div>
              <div className="field"><label>Email</label><input name="email" type="email" defaultValue={crm.email ?? ""} /></div>
              <div className="field"><label>Where from</label>
                <select name="source" defaultValue={crm.source ?? ""}><option value="">—</option>{Object.entries(SOURCES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
              <div className="field"><label>Salesperson</label>
                <select name="assigned_staff_id" defaultValue={crm.assigned_staff_id ?? ""}><option value="">—</option>
                  {(staffList ?? []).map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select></div>
              <button className="btn small" type="submit">Save details</button>
            </form>
          </details>
          <h3 className="small">Log call / note</h3>
          <CrmContactForm customerId={cust.id} backTo={`/customers/${cust.id}`} />
          {(contacts ?? []).length > 0 && (
            <table className="small" style={{ marginTop: 12 }}><tbody>
              {(contacts ?? []).map((n) => (
                <tr key={n.id}>
                  <td className="nowrap">{fmtDate(n.created_at)}</td>
                  <td className="nowrap">{KIND_LABEL[n.kind] ?? n.kind}{n.outcome && <> · {OUTCOME_LABEL[n.outcome] ?? n.outcome}</>}</td>
                  <td>{n.body}</td>
                  <td className="nowrap">{n.follow_up_on && (n.follow_up_done_at
                    ? <span className="badge ok">✓ {fmtDate(n.follow_up_on)}</span>
                    : <form action={finishFollowUp} className="row" style={{ gap: 4 }}>
                        <input type="hidden" name="contact_id" value={n.id} /><input type="hidden" name="customer_id" value={cust.id} />
                        <input type="hidden" name="back" value={`/customers/${cust.id}`} />
                        <span className="badge warn">⏰ {fmtDate(n.follow_up_on)}</span>
                        <button className="btn small secondary" type="submit">Done</button></form>)}</td>
                </tr>
              ))}
            </tbody></table>
          )}
        </div>
      )}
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
      {!cust.is_walk_in && (
        <form className="card row" action={`/customers/${cust.id}/statement`} style={{ gap: 8, flexWrap: "wrap", alignItems: "end" }}>
          <h2 style={{ width: "100%", margin: 0 }}>{t("money.statement")}</h2>
          <div className="field" style={{ marginBottom: 0 }}><label>From</label><input type="date" name="from" /></div>
          <div className="field" style={{ marginBottom: 0 }}><label>To</label><input type="date" name="to" /></div>
          <button className="btn small secondary" type="submit">Open statement</button>
          <span className="small muted">Empty dates: the last 90 days. PDF and WhatsApp on the next screen.</span>
        </form>
      )}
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
          <form action={setReseller} style={{ marginTop: 12 }}><input type="hidden" name="customer_id" value={cust.id} />
            <input type="hidden" name="on" value={cust.is_reseller ? "0" : "1"} />
            <p className="small">{cust.is_reseller
              ? <><span className="badge ok">Reseller</span> Their page also shows what they owe, the credit limit and what is left, open invoices and payments.</>
              : "Reseller (agrovet)? Their page can also show what they owe, the credit limit, open invoices and payments."}</p>
            <button className="btn small secondary" type="submit">{cust.is_reseller ? "Not a reseller" : "Mark as reseller"}</button></form>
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
