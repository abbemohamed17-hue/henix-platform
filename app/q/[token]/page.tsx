import type { Metadata } from "next";
import { BrandColors, Logo } from "@/components/Shell";
import { publicBrand } from "@/lib/company-server";
import { HENIX_BRAND } from "@/lib/company";
import { fmtDate } from "@/lib/format";
import { clientIp } from "@/lib/ip";
import { formatMinor } from "@/lib/money";
import { waLink } from "@/lib/phone";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  return { title: `${(await publicBrand("quote", (await params).token)).short_name} quote`, robots: { index: false, follow: false } };
}

type Quote = {
  number: string; issued_on: string; valid_until: string; note: string | null; status: string; currency: string; expired: boolean;
  customer: string; total_minor: number;
  branch: { name: string; address: string | null; phone: string | null; whatsapp: string | null };
  lines: { name: string; bag_size_kg: number; bags: number; unit_price_minor: number }[];
};

/** The customer's view of one quote (link sent on WhatsApp). Opening it is counted for follow-up. */
export default async function PublicQuote({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const admin = supabaseAdmin();
  const { data: allowed } = await admin.rpc("rate_limit_hit", { p_key: `quote-view-ip:${await clientIp()}`, p_max: 120, p_window_seconds: 600 });
  const { data } = allowed ? await admin.rpc("public_quote_view", { p_token: token }) : { data: null };
  const q = data as Quote | null;
  const brand = allowed ? await publicBrand("quote", token) : HENIX_BRAND;
  const header = (
    <header className="shop-top"><BrandColors brand={brand} /><div className="shop-top-row"><Logo brand={brand} />{q && <span className="shop-loc">📍 {q.branch.name}</span>}</div></header>
  );
  if (!allowed) return <div className="shop">{header}<main style={{ maxWidth: 560 }}><div className="notice warn">Too many visits from this phone. Please wait a few minutes.</div></main></div>;
  if (!q) return <div className="shop">{header}<main style={{ maxWidth: 560 }}><div className="notice warn">This quote link is not valid any more. Ask {brand.short_name} on WhatsApp for a new quote.</div></main></div>;
  const m = (v: number) => formatMinor(v, q.currency);
  const yes = `Hello ${brand.short_name} ${q.branch.name}, this is ${q.customer}. Yes, I want to order quote ${q.number}.`;

  return (
    <div className="shop">
      {header}
      <main style={{ maxWidth: 640 }}>
        <section className="shop-hero">
          <h1>Quote {q.number}</h1>
          <p>For {q.customer} · {fmtDate(q.issued_on)} · valid until {fmtDate(q.valid_until)}</p>
        </section>
        {q.status === "converted" && <div className="notice ok">This quote is now an order. Thank you!</div>}
        {q.expired && <div className="notice warn">This quote ended on {fmtDate(q.valid_until)}. Message us for today&apos;s prices.</div>}
        <div className="card table-wrap">
          <table>
            <thead><tr><th>Product</th><th className="right">Bags</th><th className="right">Price</th><th className="right">Amount</th></tr></thead>
            <tbody>
              {q.lines.map((l, k) => (
                <tr key={k}><td>{l.name}</td><td className="right">{l.bags}</td><td className="right">{m(l.unit_price_minor)}</td><td className="right">{m(l.bags * Number(l.unit_price_minor))}</td></tr>
              ))}
            </tbody>
            <tfoot><tr><th colSpan={3}>Total</th><th className="right">{m(q.total_minor)}</th></tr></tfoot>
          </table>
          {q.note && <p className="small" style={{ marginTop: 8 }}>{q.note}</p>}
          <p className="small muted" style={{ marginTop: 8 }}>Prices per bag. Stock is reserved only when you order.</p>
        </div>
        {q.status === "open" && !q.expired && q.branch.whatsapp && (
          <a className="btn wa block" target="_blank" rel="noreferrer" href={waLink(q.branch.whatsapp, yes)}>Yes, I want to order</a>
        )}
        <footer className="shop-foot">
          {brand.name} {q.branch.name}{q.branch.address ? ` · ${q.branch.address}` : ""}{q.branch.phone ? ` · ${q.branch.phone}` : ""}
        </footer>
      </main>
    </div>
  );
}
