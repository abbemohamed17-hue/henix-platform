import { QtyInput } from "@/components/QtyInput";
import { SubmitButton } from "@/components/SubmitButton";
import { RequestKey } from "@/components/RequestKey";
import type { Metadata } from "next";
import { ProductArt } from "@/components/ProductArt";
import { BrandColors, Logo } from "@/components/Shell";
import { publicBrand } from "@/lib/company-server";
import { HENIX_BRAND } from "@/lib/company";
import { one, type SP } from "@/lib/flash";
import { fmtDate, todayLocal } from "@/lib/format";
import { clientIp } from "@/lib/ip";
import { formatMinor } from "@/lib/money";
import { waLink } from "@/lib/phone";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { againLines, type LastOrder } from "@/lib/reorder";
import { COMPLAINT_KINDS, KIND_LABEL } from "@/lib/lab";
import { customerComplaint, customerOrder } from "./actions";
import { debitCredit, KIND_LABEL as ST_LABEL, rowDetail, type StatementRow } from "@/lib/statement";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const daysBefore = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  return { title: `My ${(await publicBrand("customer", (await params).token)).short_name} page`, robots: { index: false, follow: false } };
}

type Prod = { id: string; name: string; bag_size_kg: number; price_minor: number; currency: string; stock: "in" | "low" | "out";
  tiers?: { min_bags: number; price_minor: number }[] };
type View = {
  customer: { name: string; phone: string | null; location: string | null; whatsapp_confirmed: boolean };
  branch: { code: string; name: string; currency: string; address: string | null; phone: string | null; whatsapp: string | null };
  products: Prod[];
  orders: { number: string; status: string; ordered_at: string; currency: string; total_minor: number; link: string | null }[];
};
type Account = {
  currency: string; balance_minor: number; credit_limit_minor: number | null; available_minor: number | null;
  invoices: { number: string; issued_on: string; due_on: string; total_minor: number; open_minor: number; overdue: boolean }[];
  payments: { number: string; paid_on: string; amount_minor: number; method: string; invoice: string | null }[];
};
const METHOD: Record<string, string> = { cash: "Cash", mobile_money: "Mobile money", bank: "Bank" };
const STATUS: Record<string, string> = { new: "Received", confirmed: "Confirmed", loaded: "On the way", delivered: "Delivered", paid: "Paid", cancelled: "Cancelled" };

export default async function CustomerHome({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: SP }) {
  const { token } = await params;
  const sp = await searchParams;
  const admin = supabaseAdmin();
  const { data: allowed } = await admin.rpc("rate_limit_hit", { p_key: `cust-view:${await clientIp()}`, p_max: 120, p_window_seconds: 600 });
  const { data } = allowed ? await admin.rpc("public_customer_page", { p_token: token }) : { data: null };
  const v = data as View | null;
  const brand = allowed ? await publicBrand("customer", token) : HENIX_BRAND;
  const H = brand.short_name;
  // the last order (to order again) and, for resellers, their account; both only for this token
  const [{ data: lastData }, { data: accData }] = v
    ? await Promise.all([admin.rpc("public_customer_last_order", { p_token: token }), admin.rpc("public_customer_account", { p_token: token })])
    : [{ data: null }, { data: null }];
  const again = v ? againLines(lastData as LastOrder | null, v.products) : null;
  const acc = accData as Account | null;
  const { data: lotData } = v ? await admin.rpc("public_customer_lots", { p_token: token }) : { data: null };
  const myLots = (lotData ?? []) as { lot_id: string; lot_no: string; product: string; bags: number; last_at: string }[];
  // the customer's own statement: only on a staff-made page (the database returns nothing otherwise)
  const sTo = DAY.test(one(sp.to) ?? "") ? one(sp.to)! : todayLocal();
  const sFrom = DAY.test(one(sp.from) ?? "") ? one(sp.from)! : daysBefore(sTo, 90);
  const { data: stData } = v ? await admin.rpc("public_customer_statement", { p_token: token, p_from: sFrom, p_to: sTo }) : { data: null };
  const st = (stData ?? []) as StatementRow[];
  const header = (name?: string) => (
    <header className="shop-top"><BrandColors brand={brand} /><div className="shop-top-row"><Logo brand={brand} />{name && <span className="shop-loc">📍 {name}</span>}</div></header>
  );
  if (!allowed) return <div className="shop">{header()}<main style={{ maxWidth: 560 }}><div className="notice warn">Too many visits from this phone. Please wait a few minutes.</div></main></div>;
  if (!v) return <div className="shop">{header()}<main style={{ maxWidth: 560 }}><div className="notice warn">This page link is not valid any more. Ask {H} on WhatsApp for your new link.</div></main></div>;

  const { customer: me, branch: b } = v;
  const connectText = `Hello ${H} ${b.name}, this is ${me.name}. Please connect my WhatsApp to my ${H} page.`;
  return (
    <div className="shop">
      {header(b.name)}
      <main style={{ maxWidth: 640 }}>
        {one(sp.welcome) && <div className="notice ok">Your page is ready. Save it: add it to your home screen or keep this link in WhatsApp.</div>}
        {one(sp.err) && <div className="notice warn">{one(sp.err)}</div>}
        {one(sp.ok) && <div className="notice ok">{one(sp.ok)}</div>}
        <section className="shop-hero">
          <h1>Hello {me.name}</h1>
          <p>Order {H} feed here and follow your orders. We confirm every order on WhatsApp{me.phone ? ` (${me.phone})` : ""}.</p>
        </section>

        {!me.whatsapp_confirmed && b.whatsapp && (
          <div className="card">
            <h2>Connect your WhatsApp</h2>
            <p className="small">Send us one message from your WhatsApp. Then we know the number is yours and send order confirmations there.</p>
            <a className="btn wa block" target="_blank" rel="noreferrer" href={waLink(b.whatsapp, connectText)}>Connect WhatsApp</a>
          </div>
        )}
        {me.whatsapp_confirmed && <div className="notice ok">✓ WhatsApp connected</div>}

        {again && again.lines.length > 0 && (
          <form action={customerOrder} className="card" id="again">
            <RequestKey />
            <input type="hidden" name="token" value={token} />
            <input type="hidden" name="again" value="1" />
            <h2>Order again</h2>
            <p className="small muted">Same as your last order {(lastData as LastOrder).number} ({fmtDate((lastData as LastOrder).ordered_at)}), at today&apos;s prices. Change the bags if you want.</p>
            {again.lines.map(({ product: p, bags }) => (
              <div className="row between" key={p.id} style={{ padding: "8px 0", borderBottom: "1px solid var(--line, #e5e7eb)" }}>
                <div style={{ flex: 1 }}>
                  <b>{p.name}</b>
                  <div className="small muted">{formatMinor(p.price_minor, p.currency)} / bag{p.stock === "low" && " · few left"}</div>
                </div>
                <input type="hidden" name="product_id" value={p.id} />
                <QtyInput name={`bags_${p.id}`} defaultValue={bags} label={`Bags of ${p.name}`} />
              </div>
            ))}
            {again.gone.length > 0 && <p className="small muted">Not available now: {again.gone.join(", ")}.</p>}
            <input type="hidden" name="how" value="delivery" />
            <SubmitButton className="btn accent block" pendingText="Sending…">Send this order again</SubmitButton>
            <p className="small muted" style={{ marginTop: 8 }}>{H} confirms the order on WhatsApp before it is sent out.</p>
          </form>
        )}

        {acc && (
          <div className="card" id="account">
            <h2>My account</h2>
            <div className="tiles">
              <div className="tile"><small>I owe {H}</small><span className="big">{formatMinor(acc.balance_minor, acc.currency)}</span></div>
              <div className="tile"><small>Credit limit</small><span className="big">{acc.credit_limit_minor == null ? "Not set" : formatMinor(acc.credit_limit_minor, acc.currency)}</span></div>
              {acc.available_minor != null && <div className="tile"><small>Credit left</small><span className="big">{formatMinor(acc.available_minor, acc.currency)}</span></div>}
            </div>
            <h3 style={{ marginTop: 12 }}>Open invoices</h3>
            {acc.invoices.length === 0 ? <p className="small muted">No open invoices.</p> : (
              <table className="small"><thead><tr><th>Invoice</th><th>Due</th><th className="right">Open</th></tr></thead><tbody>
                {acc.invoices.map((i) => (
                  <tr key={i.number}>
                    <td>{i.number}<div className="muted">{fmtDate(i.issued_on)}</div></td>
                    <td>{fmtDate(i.due_on)}{i.overdue && <> <span className="badge bad">Past due</span></>}</td>
                    <td className="right">{formatMinor(i.open_minor, acc.currency)}<div className="muted">of {formatMinor(i.total_minor, acc.currency)}</div></td>
                  </tr>
                ))}
              </tbody></table>
            )}
            <h3 style={{ marginTop: 12 }}>Payments made</h3>
            {acc.payments.length === 0 ? <p className="small muted">No payments yet.</p> : (
              <table className="small"><tbody>
                {acc.payments.map((p) => (
                  <tr key={p.number}>
                    <td>{p.number}{p.invoice && <div className="muted">for {p.invoice}</div>}</td>
                    <td>{fmtDate(p.paid_on)}</td>
                    <td>{METHOD[p.method] ?? p.method}</td>
                    <td className="right">{formatMinor(p.amount_minor, acc.currency)}</td>
                  </tr>
                ))}
              </tbody></table>
            )}
            <p className="small muted" style={{ marginTop: 8 }}>Something wrong? Message {H} on WhatsApp.</p>
          </div>
        )}

        <form action={customerOrder} className="card" id="order">
          <RequestKey />
          <h2>New order</h2>
          <input type="hidden" name="token" value={token} />
          {v.products.map((p) => (
            <div className="row between" key={p.id} style={{ padding: "8px 0", borderBottom: "1px solid var(--line, #e5e7eb)" }}>
              <ProductArt name={p.name} kg={p.bag_size_kg} size={48} />
              <div style={{ flex: 1 }}>
                <b>{p.name}</b>
                <div className="small muted">{formatMinor(p.price_minor, p.currency)} / {Number(p.bag_size_kg)} kg bag
                  {(p.tiers ?? []).map((x) => <span key={x.min_bags}> · {x.min_bags}+ bags: {formatMinor(x.price_minor, p.currency)}</span>)}
                  {p.stock === "low" && " · few left"}{p.stock === "out" && " · sold out"}</div>
              </div>
              {p.stock !== "out" && (<>
                <input type="hidden" name="product_id" value={p.id} />
                <QtyInput name={`bags_${p.id}`} label={`Bags of ${p.name}`} />
              </>)}
            </div>
          ))}
          <div className="field" style={{ marginTop: 12 }}><label>Delivery or pickup?</label>
            <select name="how" defaultValue="delivery"><option value="delivery">Deliver to me{me.location ? ` (${me.location})` : ""}</option><option value="pickup">I pick up</option></select></div>
          <div className="field"><label>Message to {H} (optional)</label><input name="note" maxLength={300} placeholder="For example: deliver after 2 pm" /></div>
          <SubmitButton className="btn accent block">Send order</SubmitButton>
          <p className="small muted" style={{ marginTop: 8 }}>You pay when {H} confirms the order. Prices per bag.</p>
        </form>

        <div className="card">
          <h2>My orders</h2>
          {v.orders.length === 0 ? <p className="small muted">No orders yet.</p> : (
            <table className="small"><tbody>
              {v.orders.map((o) => (
                <tr key={o.number}>
                  <td>{o.link ? <a href={`/o/${o.link}`}>{o.number}</a> : o.number}</td>
                  <td>{fmtDate(o.ordered_at)}</td>
                  <td>{STATUS[o.status] ?? o.status}</td>
                  <td className="right">{formatMinor(o.total_minor, o.currency)}</td>
                </tr>
              ))}
            </tbody></table>
          )}
        </div>
        {myLots.length > 0 && (
          <div className="card" id="complaint">
            <h2>My deliveries</h2>
            <p className="small muted">Every {H} bag has a lot number. Open the lab certificate of a lot you received, or tell us about a problem.</p>
            <table className="small"><tbody>
              {myLots.map((l) => (
                <tr key={l.lot_id}><td>{l.product}</td><td>Lot {l.lot_no}</td><td>{l.bags} bags · {fmtDate(l.last_at)}</td>
                  <td className="right"><a href={`/c/${token}/certificate/${l.lot_id}`} target="_blank" rel="noreferrer">Certificate</a></td></tr>
              ))}
            </tbody></table>
            <form action={customerComplaint} style={{ marginTop: 12 }}>
              <h3>Report a problem</h3>
              <input type="hidden" name="token" value={token} />
              <div className="field"><label>Which delivery?</label>
                <select name="lot_id" required>{myLots.map((l) => <option key={l.lot_id} value={l.lot_id}>{l.product} · lot {l.lot_no}</option>)}</select></div>
              <div className="field"><label>What kind of problem?</label>
                <select name="kind" defaultValue="quality">{COMPLAINT_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></div>
              <div className="field"><label>What is wrong?</label><textarea name="note" required minLength={3} maxLength={1000} rows={3} /></div>
              <SubmitButton className="btn block">Send to {H}</SubmitButton>
            </form>
          </div>
        )}
        {st.length >= 2 && (
          <div className="card" id="statement">
            <h2>My statement</h2>
            <form className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "end", marginBottom: 8 }} action={`/c/${token}#statement`}>
              <div className="field" style={{ marginBottom: 0 }}><label>From</label><input type="date" name="from" defaultValue={sFrom} /></div>
              <div className="field" style={{ marginBottom: 0 }}><label>To</label><input type="date" name="to" defaultValue={sTo} /></div>
              <button className="btn small secondary" type="submit">Show</button>
            </form>
            <table className="small"><tbody>
              <tr><td>{fmtDate(st[0].entry_date)}</td><td><b>{ST_LABEL.opening}</b></td><td></td><td className="right"><b>{formatMinor(st[0].balance_minor, st[0].currency)}</b></td></tr>
              {st.slice(1, -1).map((r) => {
                const { debit, credit } = debitCredit(r);
                return (
                  <tr key={`${r.line}-${r.number}`}>
                    <td className="nowrap">{fmtDate(r.entry_date)}</td>
                    <td>{ST_LABEL[r.kind] ?? r.kind} {r.number}<div className="muted">{rowDetail(r)}</div></td>
                    <td className="right">{debit ? `+${formatMinor(debit, r.currency)}` : `-${formatMinor(credit, r.currency)}`}</td>
                    <td className="right">{formatMinor(r.balance_minor, r.currency)}</td>
                  </tr>
                );
              })}
              <tr><td>{fmtDate(st[st.length - 1].entry_date)}</td><td><b>{ST_LABEL.closing}</b></td><td></td>
                <td className="right"><b>{formatMinor(st[st.length - 1].balance_minor, st[st.length - 1].currency)}</b></td></tr>
            </tbody></table>
            <p className="small muted" style={{ marginTop: 6 }}>+ raises what you owe, - lowers it. A question about a line? WhatsApp us.</p>
          </div>
        )}
        <footer className="shop-foot">
          {brand.name} {b.name}{b.address ? ` · ${b.address}` : ""}{b.phone ? ` · ${b.phone}` : ""}
          {b.whatsapp && <> · <a target="_blank" rel="noreferrer" href={waLink(b.whatsapp, `Hello ${H} ${b.name}, this is ${me.name}.`)}>WhatsApp us</a></>}
        </footer>
      </main>
    </div>
  );
}
