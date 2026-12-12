/* eslint-disable @typescript-eslint/no-explicit-any */
import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/PrintButton";
import { Flash, Shell } from "@/components/Shell";
import { SharePdf } from "@/components/SharePdf";
import { SubmitButton } from "@/components/SubmitButton";
import { WaSend } from "@/components/WaSend";
import type { SP } from "@/lib/flash";
import { appUrl, fmtDate, todayLocal } from "@/lib/format";
import { quoteFollowUpDue } from "@/lib/crm";
import { formatMinor } from "@/lib/money";
import { signDoc } from "@/lib/sign";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { cancelQuote, convertQuote } from "../actions";
import { CreditNotice } from "@/components/CreditNotice";
import { creditLabels } from "@/lib/credit";
import { loadTerms } from "@/lib/credit-server";

/** One quote as the paper document: print, PDF, WhatsApp, make order, cancel. */
export default async function QuotePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "sales_clerk"] });
  const { id } = await params;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const [{ data: q }, { data: lines }] = await Promise.all([
    sb.from("quotes").select("*, customers(name, phone, location), branches(name), orders(number)").eq("id", id).maybeSingle(),
    sb.from("quote_lines").select("bags, unit_price_minor, list_price_minor, currency, products(name)").eq("quote_id", id).order("created_at"),
  ]);
  if (!q) notFound();
  const x = q as any;
  // the customer's view link (/q/<token>): made once; opening it is counted for follow-up
  const [{ data: viewToken }, { data: seen }] = x.status === "cancelled"
    ? [{ data: null }, { data: null }]
    : await Promise.all([
      sb.rpc("quote_view_link", { p_quote: id }),
      sb.from("quote_views").select("open_count, first_opened_at, last_opened_at").eq("quote_id", id).maybeSingle(),
    ]);
  const viewUrl = viewToken ? `${appUrl()}/q/${viewToken}` : null;
  const follow = quoteFollowUpDue(x, todayLocal());
  const m = (v: number | string) => formatMinor(v, x.currency);
  const total = ((lines ?? []) as any[]).reduce((a, l) => a + l.bags * Number(l.unit_price_minor), 0);
  const open = x.status === "open";
  const term = open ? (await loadTerms(sb, x.branch_id, x.customer_id))[x.customer_id] : undefined;
  const expired = open && x.valid_until < todayLocal();
  const text = `${c.me.company.short_name} ${x.branches?.name ?? ""}: quote ${x.number}. ${((lines ?? []) as any[]).map((l) => `${l.bags} x ${l.products?.name} at ${m(l.unit_price_minor)}`).join(", ")}. Total ${m(total)}. Valid until ${fmtDate(x.valid_until)}. Reply here to order. ${viewUrl ? `See the quote: ${viewUrl}` : `PDF: ${signDoc("quote", id, 30)}`}`;

  return (
    <Shell ctx={c} title={`Quote ${x.number}`} back="/quotes">
      <Flash sp={sp} />
      <div className="row no-print" style={{ marginBottom: 12 }}>
        <PrintButton />
        <a className="btn secondary" target="_blank" href={`/api/pdf/quote/${id}`}>Open PDF</a>
        {x.order_id && <Link className="btn" href={`/orders/${x.order_id}`}>Order {x.orders?.number}</Link>}
      </div>
      {x.status !== "cancelled" && (
        <div className="row no-print" style={{ gap: 6, marginBottom: 12 }}>
          {Number(seen?.open_count ?? 0) > 0
            ? <span className="badge ok">👁 Opened {seen!.open_count}× · first {fmtDate(seen!.first_opened_at)}{seen!.last_opened_at !== seen!.first_opened_at ? ` · last ${fmtDate(seen!.last_opened_at)}` : ""}</span>
            : <span className="badge">Not opened yet</span>}
          {follow && <span className="badge warn">Follow up: sent 3+ days ago, no order yet</span>}
        </div>
      )}
      {expired && <div className="notice warn">This quote expired on {fmtDate(x.valid_until)}. You can still make it an order if the customer agrees.</div>}

      <article className="paper">
        {x.status === "cancelled" && <div className="stamp">CANCELLED</div>}
        <header className="paper-head">
          {c.me.company.logo_url && <img src={c.me.company.logo_url} alt={c.me.company.short_name} />}
          <div><b>HENIX FEEDS</b><div>{x.branches?.name}</div></div>
        </header>
        <div className="paper-title"><h1>Quote</h1><b>{x.number}</b></div>
        <dl className="paper-meta">
          <dt>Date</dt><dd>{fmtDate(x.issued_on)}</dd>
          <dt>Valid until</dt><dd>{fmtDate(x.valid_until)}</dd>
          <dt>Customer</dt><dd>{x.customers?.name}</dd>
          {x.customers?.phone && <><dt>Phone</dt><dd>{x.customers.phone}</dd></>}
          {x.note && <><dt>Note</dt><dd>{x.note}</dd></>}
        </dl>
        <table className="paper-lines">
          <thead><tr><th>Product</th><th className="right">Bags</th><th className="right">Price</th><th className="right">Amount</th></tr></thead>
          <tbody>{((lines ?? []) as any[]).map((l, k) => (
            <tr key={k}><td>{l.products?.name}</td><td className="right">{l.bags}</td><td className="right">{m(l.unit_price_minor)}</td>
              <td className="right">{m(l.bags * Number(l.unit_price_minor))}</td></tr>))}</tbody>
        </table>
        <div className="paper-totals"><div className="grand"><span>Total</span><b>{m(total)}</b></div></div>
        <footer className="paper-foot">Prices valid until the date above. Stock is reserved only when you order.</footer>
      </article>

      {open && (
        <div className="card no-print">
          <h2>Customer said yes?</h2>
          <p className="small muted">Makes a normal order with these bags and prices. Then confirm and send it out as usual.</p>
          <form action={convertQuote}>
            <input type="hidden" name="quote_id" value={id} />
            <input type="hidden" name="customer_id" value={x.customer_id} />
            {term && <CreditNotice n={term.credit} extra={total} currency={x.currency} isOwner={c.me.role === "owner"} labels={creditLabels(c.t)} />}
            <SubmitButton className="btn accent block" pendingText="Making order…">Make order</SubmitButton>
          </form>
        </div>
      )}

      {x.status !== "cancelled" && (
        <div className="card no-print">
          <h2>Send to the customer</h2>
          <SharePdf url={`/api/pdf/quote/${id}`} filename={x.number} label="Send quote PDF (WhatsApp)" />
          <p className="small muted" style={{ marginTop: 12 }}>Or send a short message with the link:</p>
          <WaSend phone={x.customers?.phone} text={text} label="Send quote on WhatsApp" />
          {viewUrl && <p className="small muted" style={{ marginTop: 8 }}>The message has the customer&apos;s own quote link. You see here when they open it.</p>}
        </div>
      )}

      {open && (
        <div className="card no-print">
          <h2>Cancel this quote</h2>
          <form action={cancelQuote}>
            <input type="hidden" name="quote_id" value={id} />
            <input type="hidden" name="customer_id" value={x.customer_id} />
            {term && <CreditNotice n={term.credit} extra={total} currency={x.currency} isOwner={c.me.role === "owner"} labels={creditLabels(c.t)} />}
            <SubmitButton className="btn danger">Cancel quote</SubmitButton>
          </form>
        </div>
      )}
    </Shell>
  );
}
