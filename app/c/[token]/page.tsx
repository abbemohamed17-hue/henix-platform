import { QtyInput } from "@/components/QtyInput";
import { SubmitButton } from "@/components/SubmitButton";
import { RequestKey } from "@/components/RequestKey";
import type { Metadata } from "next";
import { ProductArt } from "@/components/ProductArt";
import { Logo } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { fmtDate, todayLocal } from "@/lib/format";
import { clientIp } from "@/lib/ip";
import { formatMinor } from "@/lib/money";
import { waLink } from "@/lib/phone";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { customerOrder } from "./actions";
import { debitCredit, KIND_LABEL, rowDetail, type StatementRow } from "@/lib/statement";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const daysBefore = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "My Henix page", robots: { index: false, follow: false } };

type Prod = { id: string; name: string; bag_size_kg: number; price_minor: number; currency: string; stock: "in" | "low" | "out" };
type View = {
  customer: { name: string; phone: string | null; location: string | null; whatsapp_confirmed: boolean };
  branch: { code: string; name: string; currency: string; address: string | null; phone: string | null; whatsapp: string | null };
  products: Prod[];
  orders: { number: string; status: string; ordered_at: string; currency: string; total_minor: number; link: string | null }[];
};
const STATUS: Record<string, string> = { new: "Received", confirmed: "Confirmed", loaded: "On the way", delivered: "Delivered", paid: "Paid", cancelled: "Cancelled" };

export default async function CustomerHome({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: SP }) {
  const { token } = await params;
  const sp = await searchParams;
  const admin = supabaseAdmin();
  const { data: allowed } = await admin.rpc("rate_limit_hit", { p_key: `cust-view:${await clientIp()}`, p_max: 120, p_window_seconds: 600 });
  const { data } = allowed ? await admin.rpc("public_customer_page", { p_token: token }) : { data: null };
  const v = data as View | null;
  // the customer's own statement: only on a staff-made page (the database returns nothing otherwise)
  const sTo = DAY.test(one(sp.to) ?? "") ? one(sp.to)! : todayLocal();
  const sFrom = DAY.test(one(sp.from) ?? "") ? one(sp.from)! : daysBefore(sTo, 90);
  const { data: stData } = v ? await admin.rpc("public_customer_statement", { p_token: token, p_from: sFrom, p_to: sTo }) : { data: null };
  const st = (stData ?? []) as StatementRow[];
  const header = (name?: string) => (
    <header className="shop-top"><div className="shop-top-row"><Logo />{name && <span className="shop-loc">📍 {name}</span>}</div></header>
  );
  if (!allowed) return <div className="shop">{header()}<main style={{ maxWidth: 560 }}><div className="notice warn">Too many visits from this phone. Please wait a few minutes.</div></main></div>;
  if (!v) return <div className="shop">{header()}<main style={{ maxWidth: 560 }}><div className="notice warn">This page link is not valid any more. Ask Henix on WhatsApp for your new link.</div></main></div>;

  const { customer: me, branch: b } = v;
  const connectText = `Hello Henix ${b.name}, this is ${me.name}. Please connect my WhatsApp to my Henix page.`;
  return (
    <div className="shop">
      {header(b.name)}
      <main style={{ maxWidth: 640 }}>
        {one(sp.welcome) && <div className="notice ok">Your page is ready. Save it: add it to your home screen or keep this link in WhatsApp.</div>}
        {one(sp.err) && <div className="notice warn">{one(sp.err)}</div>}
        <section className="shop-hero">
          <h1>Hello {me.name}</h1>
          <p>Order Henix feed here and follow your orders. We confirm every order on WhatsApp{me.phone ? ` (${me.phone})` : ""}.</p>
        </section>

        {!me.whatsapp_confirmed && b.whatsapp && (
          <div className="card">
            <h2>Connect your WhatsApp</h2>
            <p className="small">Send us one message from your WhatsApp. Then we know the number is yours and send order confirmations there.</p>
            <a className="btn wa block" target="_blank" rel="noreferrer" href={waLink(b.whatsapp, connectText)}>Connect WhatsApp</a>
          </div>
        )}
        {me.whatsapp_confirmed && <div className="notice ok">✓ WhatsApp connected</div>}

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
          <div className="field"><label>Message to Henix (optional)</label><input name="note" maxLength={300} placeholder="For example: deliver after 2 pm" /></div>
          <SubmitButton className="btn accent block">Send order</SubmitButton>
          <p className="small muted" style={{ marginTop: 8 }}>You pay when Henix confirms the order. Prices per bag.</p>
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
        {st.length >= 2 && (
          <div className="card" id="statement">
            <h2>My statement</h2>
            <form className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "end", marginBottom: 8 }} action={`/c/${token}#statement`}>
              <div className="field" style={{ marginBottom: 0 }}><label>From</label><input type="date" name="from" defaultValue={sFrom} /></div>
              <div className="field" style={{ marginBottom: 0 }}><label>To</label><input type="date" name="to" defaultValue={sTo} /></div>
              <button className="btn small secondary" type="submit">Show</button>
            </form>
            <table className="small"><tbody>
              <tr><td>{fmtDate(st[0].entry_date)}</td><td><b>{KIND_LABEL.opening}</b></td><td></td><td className="right"><b>{formatMinor(st[0].balance_minor, st[0].currency)}</b></td></tr>
              {st.slice(1, -1).map((r) => {
                const { debit, credit } = debitCredit(r);
                return (
                  <tr key={`${r.line}-${r.number}`}>
                    <td className="nowrap">{fmtDate(r.entry_date)}</td>
                    <td>{KIND_LABEL[r.kind] ?? r.kind} {r.number}<div className="muted">{rowDetail(r)}</div></td>
                    <td className="right">{debit ? `+${formatMinor(debit, r.currency)}` : `-${formatMinor(credit, r.currency)}`}</td>
                    <td className="right">{formatMinor(r.balance_minor, r.currency)}</td>
                  </tr>
                );
              })}
              <tr><td>{fmtDate(st[st.length - 1].entry_date)}</td><td><b>{KIND_LABEL.closing}</b></td><td></td>
                <td className="right"><b>{formatMinor(st[st.length - 1].balance_minor, st[st.length - 1].currency)}</b></td></tr>
            </tbody></table>
            <p className="small muted" style={{ marginTop: 6 }}>+ raises what you owe, - lowers it. A question about a line? WhatsApp us.</p>
          </div>
        )}
        <footer className="shop-foot">
          Henix Feeds {b.name}{b.address ? ` · ${b.address}` : ""}{b.phone ? ` · ${b.phone}` : ""}
          {b.whatsapp && <> · <a target="_blank" rel="noreferrer" href={waLink(b.whatsapp, `Hello Henix ${b.name}, this is ${me.name}.`)}>WhatsApp us</a></>}
        </footer>
      </main>
    </div>
  );
}
