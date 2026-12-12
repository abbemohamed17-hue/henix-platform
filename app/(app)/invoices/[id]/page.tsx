/* eslint-disable @typescript-eslint/no-explicit-any */
import { SubmitButton } from "@/components/SubmitButton";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/PrintButton";
import { Flash, Shell } from "@/components/Shell";
import { SharePdf } from "@/components/SharePdf";
import { WaSend } from "@/components/WaSend";
import { one, type SP } from "@/lib/flash";
import { fmtDate } from "@/lib/format";
import { formatMinor, TERMS, termsLabel } from "@/lib/money";
import { dueText, invoiceText } from "@/lib/orders";
import { PaymentForm } from "@/components/PaymentForm";
import { ctx } from "@/lib/session";
import { etimsConfig, group4 } from "@/lib/etims";
import { qrSvg } from "@/lib/qr";
import { supabaseServer } from "@/lib/supabase/server";
import { correctInvoice, setInvoiceTerms, voidInvoice } from "./actions";
import { correctSale } from "../../orders/actions";
import { undoPayment } from "../../money/actions";

/** One invoice, shown as the paper document, with print, PDF, WhatsApp, correct and cancel. */
export default async function InvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "sales_clerk"], perm: "invoices" });
  const { id } = await params;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const { data: st } = await sb.from("invoice_status").select("*").eq("invoice_id", id).maybeSingle();
  if (!st) notFound();
  const [{ data: inv }, { data: lines }, { data: pays }, { data: adjs }] = await Promise.all([
    sb.from("invoices").select("*, orders(number, channel), customers(id, name, phone, location, is_walk_in), branches(name)").eq("id", id).maybeSingle(),
    sb.from("order_lines").select("bags, unit_price_minor, currency, products(name)").eq("order_id", st.order_id).order("created_at"),
    sb.from("customer_payments").select("id, number, amount_minor, method, reference, paid_on, reverses_payment_id").eq("invoice_id", id).order("created_at"),
    sb.from("invoice_adjustments").select("*").eq("invoice_id", id).order("created_at"),
  ]);
  const i = inv as any;
  const cur = st.currency;
  const m = (v: number | string) => formatMinor(v, cur);
  const write = ["owner", "sales_clerk"].includes(c.me.role);
  const isVoid = !!st.is_void;
  const { data: correctedBy } = await sb.from("orders").select("id, number").eq("corrects_order_id", st.order_id).maybeSingle();
  const undone = new Set((pays ?? []).map((p: any) => p.reverses_payment_id).filter(Boolean));
  const undoable = (pays ?? []).filter((p: any) => Number(p.amount_minor) > 0 && !undone.has(p.id));
  const isReceipt = one(sp.kind) === "receipt";
  const pdfKind = isReceipt ? "receipt" : "invoice";
  const open = Number(st.open_minor);
  const walkIn = !!i?.customers?.is_walk_in;
  // KRA eTIMS (Kenya invoices only): off until ETIMS_ENABLED=1 and the KRA values are set
  const kes = cur === "KES";
  const etimsOn = kes && etimsConfig(process.env).on;
  const { data: etims } = kes ? await sb.from("etims_submissions").select("*").eq("invoice_id", id).maybeSingle() : { data: null };
  const etimsQr = etims?.status === "sent" && etims.qr_data ? await qrSvg(etims.qr_data) : null;

  return (
    <Shell ctx={c} title={`${isReceipt ? "Receipt" : "Invoice"} ${st.number}`} back="/money?tab=invoices">
      <Flash sp={sp} />
      <div className="row no-print" style={{ marginBottom: 12 }}>
        <PrintButton />
        <a className="btn secondary" target="_blank" href={`/api/pdf/${pdfKind}/${id}`}>Open PDF</a>
        <a className="btn secondary" href={`/api/pdf/${pdfKind}/${id}?download=1`}>Download PDF</a>
        <Link className="btn secondary" href={`/invoices/${id}${isReceipt ? "" : "?kind=receipt"}`}>{isReceipt ? "Show as invoice" : "Show as receipt"}</Link>
      </div>

      {!isVoid && (
        <div className="card no-print inv-state">
          {open <= 0
            ? <span className="badge ok">Paid in full</span>
            : <><span className={`badge ${st.is_overdue ? "bad" : "warn"}`}>Left to pay {m(open)}</span>
              <span className="small muted">Paid {m(st.paid_minor)} of {m(st.total_minor)} · {termsLabel(st.terms_days)} · due {dueText(st.due_on)}</span></>}
        </div>
      )}

      {kes && (
        <div className="card no-print small">
          {etims?.status === "sent" ? <><span className="badge ok">eTIMS: sent</span> KRA receipt {etims.rcpt_no}</>
            : !etimsOn ? <><span className="badge">eTIMS: off</span> <span className="muted">Kenya invoices are not sent to KRA until eTIMS is switched on.</span></>
            : etims?.status === "failed" ? <><span className="badge bad">eTIMS: not sent</span> <span className="muted">{etims.last_error} (tried {etims.attempts}×)</span></>
            : <><span className="badge warn">eTIMS: waiting</span> <span className="muted">Goes to KRA on the next run.</span></>}
        </div>
      )}

      <article className="paper">
        {isVoid && <div className="stamp">CANCELLED</div>}
        <header className="paper-head">
          {c.me.company.logo_url && <img src={c.me.company.logo_url} alt={c.me.company.short_name} />}
          <div><b>HENIX FEEDS</b><div>{i?.branches?.name}</div></div>
        </header>
        <div className="paper-title">
          <h1>{isReceipt ? "Receipt" : "Invoice"}</h1>
          <b>{st.number}</b>
        </div>
        <dl className="paper-meta">
          <dt>Date</dt><dd>{fmtDate(st.issued_on)}</dd>
          <dt>Order</dt><dd>{i?.orders?.number}</dd>
          <dt>Customer</dt><dd>{i?.customers?.name}</dd>
          {!isReceipt && <><dt>Payment</dt><dd>{termsLabel(st.terms_days)}</dd><dt>Due date</dt><dd>{fmtDate(st.due_on ?? st.issued_on)}</dd></>}
          {i?.customers?.phone && <><dt>Phone</dt><dd>{i.customers.phone}</dd></>}
          {i?.customers?.location && <><dt>Location</dt><dd>{i.customers.location}</dd></>}
        </dl>
        <table className="paper-lines">
          <thead><tr><th>Product</th><th className="right">Bags</th><th className="right">Price</th><th className="right">Amount</th></tr></thead>
          <tbody>{((lines ?? []) as any[]).map((l, k) => (
            <tr key={k}><td>{l.products?.name}</td><td className="right">{l.bags}</td><td className="right">{m(l.unit_price_minor)}</td>
              <td className="right">{m(l.bags * Number(l.unit_price_minor))}</td></tr>))}</tbody>
        </table>
        <div className="paper-totals">
          {(adjs ?? []).length > 0 && <div><span>Original total</span><b>{m(st.original_minor)}</b></div>}
          {(adjs ?? []).map((a: any) => (
            <div key={a.id}><span>{a.kind === "void" ? "Cancelled" : "Correction"} {a.number}: {a.reason}</span><b>{m(a.amount_minor)}</b></div>))}
          <div className="grand"><span>Total</span><b>{m(st.total_minor)}</b></div>
          {(pays ?? []).map((p: any) => (
            <div key={p.number}><span>{p.reverses_payment_id ? "Payment undone" : Number(p.amount_minor) < 0 ? "Refunded" : "Paid"} {fmtDate(p.paid_on)} {p.method}{p.reference ? ` ${p.reference}` : ""}</span><b>{m(p.amount_minor)}</b></div>))}
          <div><span>{open > 0 ? "Left to pay" : "Open"}</span><b>{m(st.open_minor)}</b></div>
        </div>
        {etims?.status === "sent" && (
          <div className="row" style={{ gap: 12, alignItems: "center", marginTop: 12 }}>
            {etimsQr && <div className="qr" style={{ width: 96 }} dangerouslySetInnerHTML={{ __html: etimsQr }} />}
            <div className="small">
              <b>KRA eTIMS</b><br />Invoice no. {etims.rcpt_no}{etims.total_rcpt_no ? ` / ${etims.total_rcpt_no}` : ""}<br />
              {etims.sdc_id && <>SCU ID {etims.sdc_id}<br /></>}
              Internal data {group4(etims.intrl_data)}<br />Signature {group4(etims.rcpt_sign)}
            </div>
          </div>
        )}
        <footer className="paper-foot">{etims?.status === "sent" ? `${c.me.company.name} · tax invoice reported to KRA eTIMS` : `${c.me.company.name} · internal document, not a tax invoice`}</footer>
      </article>

      {write && !isVoid && open > 0 && (
        <div className="card no-print" id="pay">
          <h2>Record a payment</h2>
          <p className="small muted">Paid part only? Write what the customer paid now, for example 79.00 of 100.00. The rest stays open on this invoice and on the customer's balance.</p>
          <PaymentForm t={c.t} customerId={i?.customers?.id} backTo={`/invoices/${id}`} currency={cur} preset={id}
            invoices={[{ invoice_id: id, number: st.number, open_minor: open, currency: cur }]} />
        </div>
      )}

      {write && !isVoid && open > 0 && !walkIn && (
        <div className="card no-print">
          <h2>Payment terms</h2>
          <form action={setInvoiceTerms} className="row" style={{ alignItems: "flex-end", gap: 8 }}>
            <input type="hidden" name="invoice_id" value={id} />
            <div className="field" style={{ flex: 1, minWidth: 160 }}><label>When must it be paid?</label>
              <select name="terms_days" defaultValue={String(st.terms_days ?? 0)}>
                {TERMS.map((d) => <option key={d} value={d}>{termsLabel(d)}{d ? ` (due ${fmtDate(addDays(st.issued_on, d))})` : ""}</option>)}
              </select></div>
            <SubmitButton className="btn secondary">Save</SubmitButton>
          </form>
        </div>
      )}

      {write && !isVoid && (
        <div className="card no-print">
          <h2>Send to the customer</h2>
          <SharePdf url={`/api/pdf/${pdfKind}/${id}`} filename={st.number} label={`Send ${isReceipt ? "receipt" : "invoice"} PDF (WhatsApp)`} />
          <p className="small muted" style={{ marginTop: 12 }}>Or send a short message with the link:</p>
          <WaSend phone={i?.customers?.phone}
            label={open > 0 ? `Tell the customer: ${m(open)} left to pay` : "Tell the customer: paid in full"}
            text={invoiceText(c.t, i?.branches?.name ?? "", { id, number: st.number, total_minor: st.total_minor, currency: cur, paid_minor: st.paid_minor, open_minor: st.open_minor, due_on: st.due_on, is_void: st.is_void }, i?.orders?.number ?? "")} />
          {open > 0 && <p className="small muted" style={{ marginTop: 8 }}>The message says what is paid, what is left, the due date, and asks the customer to give the code <b>{st.number}</b> when paying.</p>}
        </div>
      )}

      {write && !isVoid && undoable.length > 0 && (
        <div className="card no-print">
          <h2>Undo a payment</h2>
          <p className="small muted">Was a payment typed wrong (wrong amount, wrong customer, typed twice)? Undo it here and type it again correctly. A minus row is added; nothing is deleted.</p>
          {undoable.map((p: any) => (
            <form key={p.id} action={undoPayment} className="row" style={{ alignItems: "flex-end", gap: 8, marginBottom: 8 }}>
              <input type="hidden" name="payment_id" value={p.id} />
              <input type="hidden" name="back" value={`/invoices/${id}`} />
              <div style={{ minWidth: 140 }}><b>{m(p.amount_minor)}</b><div className="small muted">{p.number} · {fmtDate(p.paid_on)}</div></div>
              <div className="field" style={{ flex: 1, minWidth: 160 }}><label>Reason</label><input name="reason" required /></div>
              <SubmitButton className="btn small secondary">Undo</SubmitButton>
            </form>))}
        </div>
      )}

      {write && !isVoid && (
        <div className="card no-print">
          <h2>Change the price (discount)</h2>
          <p className="small muted">Wrong price or a discount? Write the new total. If the customer already paid more, the difference is given back as a refund. The invoice keeps its number and shows the change.</p>
          <form action={correctInvoice}>
            <input type="hidden" name="invoice_id" value={id} />
            <div className="field"><label>New total ({cur})</label><input name="new_total" inputMode="decimal" placeholder={(Number(st.total_minor) / 100).toFixed(2)} required /></div>
            <div className="field"><label>Reason</label><input name="reason" placeholder="For example: price was wrong" required /></div>
            <button className="btn accent" type="submit">Save correction</button>
          </form>
        </div>
      )}

      {correctedBy && <div className="notice info no-print">This sale was corrected by order <Link href={`/orders/${correctedBy.id}`}>{correctedBy.number}</Link>.</div>}
      {write && !isVoid && !correctedBy && (
        <div className="card no-print">
          <h2>Correct this sale</h2>
          <p className="small muted">Wrong bags, product or customer? This invoice is cancelled (money back, bags back in stock) and a new order opens with the same lines. Change it there, confirm and send it out again. The old invoice stays in the history.</p>
          <form action={correctSale}>
            <input type="hidden" name="order_id" value={st.order_id} />
            <input type="hidden" name="invoice_id" value={id} />
            <input type="hidden" name="from" value="invoice" />
            <div className="field"><label>What was wrong?</label><input name="reason" required placeholder="e.g. 15 bags, not 50" /></div>
            <button className="btn accent" type="submit">Correct this sale</button>
          </form>
        </div>
      )}

      {write && !isVoid && (
        <div className="card no-print">
          <h2>Cancel this sale</h2>
          <p className="small muted">Use this when the sale was a mistake. The invoice and receipt are marked CANCELLED and leave the sales reports. Money already paid is given back (shown as a refund), and the bags go back in stock. Everything stays in the history.</p>
          <form action={voidInvoice}>
            <input type="hidden" name="invoice_id" value={id} />
            <div className="field"><label>Reason</label><input name="reason" placeholder="For example: wrong customer" required /></div>
            <label className="row" style={{ gap: 8 }}><input type="checkbox" name="return_stock" value="yes" defaultChecked /> Put the bags back in stock</label>
            <label className="row" style={{ gap: 8, marginTop: 6 }}><input type="checkbox" name="confirm" value="yes" /> Yes, cancel {st.number}</label>
            <button className="btn danger" type="submit" style={{ marginTop: 10 }}>Cancel sale</button>
          </form>
        </div>
      )}
    </Shell>
  );
}

function addDays(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
