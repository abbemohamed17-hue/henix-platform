import { QtyInput } from "@/components/QtyInput";
import { SubmitButton } from "@/components/SubmitButton";
import { RequestKey } from "@/components/RequestKey";
import type { Metadata } from "next";
import { ProductArt } from "@/components/ProductArt";
import { Logo } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { fmtDate } from "@/lib/format";
import { clientIp } from "@/lib/ip";
import { formatMinor } from "@/lib/money";
import { waLink } from "@/lib/phone";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { COMPLAINT_KINDS, KIND_LABEL } from "@/lib/lab";
import { customerComplaint, customerOrder } from "./actions";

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
  const { data: lotData } = v ? await admin.rpc("public_customer_lots", { p_token: token }) : { data: null };
  const myLots = (lotData ?? []) as { lot_id: string; lot_no: string; product: string; bags: number; last_at: string }[];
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
        {one(sp.ok) && <div className="notice ok">{one(sp.ok)}</div>}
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
        {myLots.length > 0 && (
          <div className="card" id="complaint">
            <h2>My deliveries</h2>
            <p className="small muted">Every Henix bag has a lot number. Open the lab certificate of a lot you received, or tell us about a problem.</p>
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
              <SubmitButton className="btn block">Send to Henix</SubmitButton>
            </form>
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
