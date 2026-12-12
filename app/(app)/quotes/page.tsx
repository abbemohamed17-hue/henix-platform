import { QtyInput } from "@/components/QtyInput";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { Flash, Money, Shell } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { fmtDate, pname, todayLocal } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { quoteFollowUpDue } from "@/lib/crm";
import { convertQuote, createQuote } from "./actions";

const STATUS: Record<string, [string, string]> = { open: ["Open", "warn"], converted: ["Ordered", "ok"], cancelled: ["Cancelled", ""] };

/** Quotes: a price offer for a customer, valid until a date. No stock is reserved; one tap makes it an order. */
export default async function QuotesPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "sales_clerk"] });
  const { t, me } = c;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const b = me.branch.id;
  const [{ data: quotes }, { data: lines }, { data: customers }, { data: products }, { data: prices }, { data: views }] = await Promise.all([
    sb.from("quotes").select("id, number, issued_on, valid_until, status, currency, customers(name)").eq("branch_id", b).order("created_at", { ascending: false }).limit(100),
    sb.from("quote_lines").select("quote_id, bags, unit_price_minor").eq("branch_id", b),
    sb.from("customers").select("id, name, phone").eq("branch_id", b).eq("is_walk_in", false).eq("is_active", true).order("name"),
    sb.from("products").select("id, name, name_so").eq("is_active", true).order("name"),
    sb.from("current_prices").select("*").eq("branch_id", b),
    sb.from("quote_views").select("quote_id, open_count, first_opened_at, last_opened_at").eq("branch_id", b),
  ]);
  const seen = new Map((views ?? []).map((x) => [x.quote_id, x]));
  const totals = new Map<string, number>();
  for (const l of lines ?? []) totals.set(l.quote_id, (totals.get(l.quote_id) ?? 0) + l.bags * Number(l.unit_price_minor));
  const priced = (products ?? []).filter((p) => prices?.some((x) => x.product_id === p.id));
  const today = todayLocal();
  const in14 = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  const showForm = one(sp.new) === "1" || (quotes ?? []).length === 0;
  const followOnly = one(sp.follow) === "1";
  const due = (quotes ?? []).filter((q) => quoteFollowUpDue(q, today));
  const shown = followOnly ? due : (quotes ?? []);

  return (
    <Shell ctx={c} title="Quotes" back="/">
      <Flash sp={sp} />
      <p className="muted">A quote is a price offer. It reserves no stock. When the customer says yes, tap <b>Make order</b>.</p>

      <details className="card" open={showForm}>
        <summary><b>+ New quote</b></summary>
        <form action={createQuote} style={{ marginTop: 12 }}>
          <div className="form-grid">
            <div className="field"><label>{t("orders.customer")}</label>
              <select name="customer_id" defaultValue={one(sp.customer) ?? ""} required>
                <option value="" disabled>—</option>
                {(customers ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}{x.phone ? ` · ${x.phone}` : ""}</option>)}
              </select>
              <span className="small muted">New customer? Add them under <Link href="/customers">{t("menu.customers")}</Link> first.</span></div>
            <div className="field"><label>Valid until</label><input type="date" name="valid_until" min={today} defaultValue={in14} required /></div>
          </div>
          <p className="muted small" style={{ margin: "8px 0 6px" }}>Bags, then price per bag. Leave the price empty for the list price (a customer with a price list gets their own price and volume price), or type a lower price.</p>
          <table>
            <tbody>
              {priced.map((p) => {
                const price = prices!.find((x) => x.product_id === p.id)!;
                return (
                  <tr key={p.id}>
                    <td>{pname(p, c.locale)}<div className="muted small"><Money minor={price.price_minor} currency={price.currency} /></div></td>
                    <td style={{ width: 150 }}>
                      <input type="hidden" name="product_id" value={p.id} />
                      <QtyInput name={`bags_${p.id}`} label={t("common.bags")} max={100000} />
                    </td>
                    <td style={{ width: 110 }}>
                      <input name={`price_${p.id}`} inputMode="decimal" placeholder={(Number(price.price_minor) / 100).toFixed(2)} aria-label="Price per bag" />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="field" style={{ marginTop: 12 }}><label>{t("common.note")}</label><input name="note" maxLength={500} placeholder="For example: delivery included" /></div>
          <SubmitButton className="btn accent">Make quote</SubmitButton>
        </form>
      </details>

      {(quotes ?? []).length > 0 && (
        <div className="row" style={{ gap: 6, margin: "8px 0" }}>
          <Link className={`chip${followOnly ? "" : " on"}`} href="/quotes">All</Link>
          <Link className={`chip${followOnly ? " on" : ""}`} href="/quotes?follow=1">Follow up ({due.length})</Link>
        </div>
      )}
      {followOnly && <p className="muted small">Open quotes sent 3 or more days ago that are not an order yet. Message the customer, or tap Make order when they say yes.</p>}
      {shown.length > 0 && (
        <div className="card table-wrap"><table>
          <thead><tr><th>#</th><th>{t("orders.customer")}</th><th>Valid until</th><th className="right">{t("common.total")}</th><th>{t("common.status")}</th></tr></thead>
          <tbody>{shown.map((q) => {
            const [label, cls] = STATUS[q.status] ?? [q.status, ""];
            const expired = q.status === "open" && q.valid_until < today;
            const v = seen.get(q.id);
            const opened = Number(v?.open_count ?? 0) > 0;
            const follow = quoteFollowUpDue(q, today);
            return (
              <tr key={q.id}>
                <td><Link href={`/quotes/${q.id}`}>{q.number}</Link><div className="small muted">{fmtDate(q.issued_on)}</div></td>
                <td>{(q.customers as unknown as { name: string } | null)?.name}</td>
                <td className="nowrap">{fmtDate(q.valid_until)}</td>
                <td className="right"><Money minor={totals.get(q.id) ?? 0} currency={q.currency} /></td>
                <td>
                  {expired ? <span className="badge bad">Expired</span> : <span className={`badge ${cls}`}>{label}</span>}
                  {q.status !== "cancelled" && (opened
                    ? <div className="small" title={v?.last_opened_at ? `Last opened ${fmtDate(v.last_opened_at)}` : undefined}>👁 Opened{v!.open_count > 1 ? ` ${v!.open_count}×` : ""}</div>
                    : <div className="small muted">Not opened</div>)}
                  {follow && <div><span className="badge warn">Follow up</span></div>}
                  {follow && (
                    <form action={convertQuote} style={{ marginTop: 4 }}>
                      <input type="hidden" name="quote_id" value={q.id} />
                      <SubmitButton className="btn small accent" pendingText="Making order…">Make order</SubmitButton>
                    </form>
                  )}
                </td>
              </tr>);
          })}</tbody>
        </table></div>
      )}
      {followOnly && shown.length === 0 && <p className="muted">No quotes to follow up. 👍</p>}
    </Shell>
  );
}
