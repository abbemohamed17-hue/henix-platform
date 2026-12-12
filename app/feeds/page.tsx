import type { Metadata } from "next";
import Link from "next/link";
import { ContactForm } from "@/components/ContactForm";
import { Logo } from "@/components/Shell";
import { ProductArt, productPhoto } from "@/components/ProductArt";
import { appUrl } from "@/lib/format";
import { clientIp } from "@/lib/ip";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { ShopProduct } from "../shop/[code]/Shop";

// The public Henix Feeds website: what Henix makes, the real products and prices, and one tap
// into the web shop. On the public domain (PUBLIC_SITE_HOSTS) this page is the front page.
// It shows only what the web shop already shows: names, bag size, price and in/out of stock.

export const dynamic = "force-dynamic";

const SHOP = "mog"; // the branch that sells online today; Nairobi joins later
type ShopData = { code: string; name: string; currency: string; products: ShopProduct[] };
type Contact = { whatsapp: string | null; address: string | null; phone: string | null; email: string | null };

const TITLE = "Henix Feeds: quality animal feed, order online";
const DESCRIPTION = "Poultry, layers, kienyeji and camel feed from the Henix mill in Nairobi, Kenya. See prices and order online in Mogadishu: delivery or pickup.";

export function generateMetadata(): Metadata {
  const url = `${appUrl()}/feeds`;
  return {
    title: TITLE, description: DESCRIPTION, robots: { index: true, follow: true }, alternates: { canonical: url },
    openGraph: { title: TITLE, description: DESCRIPTION, url, siteName: "Henix Feeds", type: "website" },
    twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION },
  };
}

const money = (minor: number, cur: string) => `${cur === "USD" ? "$" : cur + " "}${(minor / 100).toFixed(minor % 100 ? 2 : 0)}`;

const ANIMALS = [
  { icon: "🐥", name: "Broilers", text: "Starter crumbs and finisher pellets for fast, even growth to market weight." },
  { icon: "🥚", name: "Layers", text: "From chick crumbs to premium layers mash, for strong birds and more eggs." },
  { icon: "🐓", name: "Kienyeji", text: "Pellets made for improved indigenous chickens raised free-range or semi-free." },
  { icon: "🐪", name: "Camels", text: "Camel pellets that support condition and milk through the dry season." },
];

const STEPS = [
  { n: "1", title: "Choose your feed", text: "Pick the bags you need. You see the price per 50 kg bag before you order." },
  { n: "2", title: "Send your order", text: "Write your name and phone, and choose delivery or pickup. No account needed." },
  { n: "3", title: "We confirm and deliver", text: "Henix calls or WhatsApps you to confirm. You pay when the order is confirmed." },
];

export default async function Landing() {
  const admin = supabaseAdmin();
  const { data: allowed } = await admin.rpc("rate_limit_hit", { p_key: `site-view:${await clientIp()}`, p_max: 300, p_window_seconds: 600 });
  const [{ data }, { data: contactData }] = allowed
    ? await Promise.all([admin.rpc("public_shop", { p_code: SHOP }), admin.rpc("public_branch_contact", { p_code: SHOP })])
    : [{ data: null }, { data: null }];
  const shop = data as ShopData | null;
  const contact = contactData as Contact | null;
  const products = shop?.products ?? [];
  const shopUrl = `/shop/${SHOP}`;
  const wa = contact?.whatsapp ? `https://wa.me/${contact.whatsapp.replace(/\D/g, "")}?text=${encodeURIComponent("Hello Henix, I would like to order feed.")}` : null;
  // white-background bag photos look best side by side (the kienyeji photo has a dark backdrop)
  const heroBags = products.filter((p) => productPhoto(p.name) && !/kienyeji/i.test(p.name)).slice(0, 3);
  const cheapest = products.length ? Math.min(...products.map((p) => p.price_minor)) : null;

  const jsonLd = {
    "@context": "https://schema.org", "@type": "Organization", name: "Henix Feeds", url: `${appUrl()}/feeds`,
    description: DESCRIPTION, logo: "https://henixgroup.co.ke/wp-content/uploads/2024/01/henix-green.png",
    makesOffer: products.map((p) => ({ "@type": "Offer", price: (p.price_minor / 100).toFixed(2), priceCurrency: p.currency,
      availability: p.stock === "out" ? "https://schema.org/OutOfStock" : "https://schema.org/InStock",
      itemOffered: { "@type": "Product", name: p.name } })),
  };

  return (
    <div className="lp">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <header className="lp-nav">
        <div className="lp-wrap lp-nav-row">
          <Link href="/feeds" aria-label="Henix Feeds home"><Logo /></Link>
          <nav className="lp-links">
            <a href="#products">Products</a>
            <a href="#how">How to order</a>
            <a href="#about">About</a>
            <a href="#contact">Contact</a>
          </nav>
          <a className="btn accent" href={shopUrl}>Order online</a>
        </div>
      </header>

      <section className="lp-hero">
        <div className="lp-wrap lp-hero-grid">
          <div>
            <span className="lp-eyebrow">Henix Feeds · Made in Nairobi, sold in Mogadishu</span>
            <h1>Feed that grows your farm.</h1>
            <p>Quality poultry and camel feed from our own mill in Kenya. See every price, order online in a minute, and get delivery or pick up in Mogadishu.</p>
            <div className="lp-cta">
              <a className="btn accent lp-big" href={shopUrl}>Order online now →</a>
              {wa && <a className="btn lp-ghost lp-big" href={wa} target="_blank" rel="noreferrer">💬 WhatsApp us</a>}
            </div>
            <ul className="lp-ticks">
              <li>✓ Pay when we confirm</li>
              <li>✓ Delivery or pickup</li>
              <li>✓ 50 kg bags{cheapest !== null && shop ? `, from ${money(cheapest, shop.currency)}` : ""}</li>
            </ul>
          </div>
          <div className="lp-hero-bags" aria-hidden="true">
            {heroBags.map((p, i) => (
              <div key={p.id} className={`lp-bag lp-bag-${i}`}><ProductArt name={p.name} kg={p.bag_size_kg} size={190} /></div>
            ))}
          </div>
        </div>
      </section>

      <section className="lp-strip">
        <div className="lp-wrap lp-strip-row">
          <div><b>Own mill</b><span>Produced in Ngong, Nairobi</span></div>
          <div><b>{products.length || 8} feeds</b><span>Broiler, layers, kienyeji, camel</span></div>
          <div><b>Clear prices</b><span>Per bag, shown before you order</span></div>
          <div><b>Fast answer</b><span>We call or WhatsApp you</span></div>
        </div>
      </section>

      <section id="products" className="lp-section">
        <div className="lp-wrap">
          <div className="lp-head">
            <h2>Our feeds</h2>
            <p>Prices for {shop?.name ?? "Mogadishu"}, per 50 kg bag. Tap a feed to put it in your basket.</p>
          </div>
          {products.length === 0 ? (
            <div className="notice">Our product list is loading. <a href={shopUrl}>Open the shop</a>.</div>
          ) : (
            <div className="lp-products">
              {products.map((p) => (
                <a key={p.id} className="lp-product" href={p.stock === "out" ? shopUrl : `${shopUrl}?add=${p.id}`}>
                  <div className="lp-product-img"><ProductArt name={p.name} kg={p.bag_size_kg} size={200} /></div>
                  <div className="lp-product-body">
                    <b>{p.name.replace(/\s*\d+\s*kg$/i, "")}</b>
                    <span className="lp-price">{money(p.price_minor, p.currency)} <small>/ {Number(p.bag_size_kg)} kg</small></span>
                    <span className={`lp-order ${p.stock === "out" ? "off" : ""}`}>{p.stock === "out" ? "Sold out for now" : "Order →"}</span>
                  </div>
                </a>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="lp-section lp-soft">
        <div className="lp-wrap">
          <div className="lp-head"><h2>Feed for every stage</h2><p>Each Henix feed is made for one animal and one stage of growth.</p></div>
          <div className="lp-animals">
            {ANIMALS.map((a) => <div key={a.name} className="lp-animal"><span>{a.icon}</span><b>{a.name}</b><p>{a.text}</p></div>)}
          </div>
        </div>
      </section>

      <section id="how" className="lp-section">
        <div className="lp-wrap">
          <div className="lp-head"><h2>Order in three steps</h2><p>From your phone, any time of day.</p></div>
          <div className="lp-steps">
            {STEPS.map((s) => <div key={s.n} className="lp-step"><span>{s.n}</span><b>{s.title}</b><p>{s.text}</p></div>)}
          </div>
          <div className="lp-center"><a className="btn accent lp-big" href={shopUrl}>Start your order →</a></div>
        </div>
      </section>

      <section id="about" className="lp-section lp-soft">
        <div className="lp-wrap lp-about">
          <div>
            <h2>About Henix Feeds</h2>
            <p>Henix Feeds Ltd makes animal feed at its own mill in Ngong, Nairobi. Every batch is weighed, bagged and numbered at the mill, then trucked to our sales branch in Mogadishu.</p>
            <p>Because we make the feed ourselves, we know what goes into every bag, and we can keep the price fair.</p>
          </div>
          <div className="lp-about-card">
            <div><span>🏭</span><b>Henix Nairobi</b><small>Mill and head office, Ngong</small></div>
            <div><span>🏬</span><b>Henix Mogadishu</b><small>Sales, delivery and pickup</small></div>
          </div>
        </div>
      </section>

      <section className="lp-final">
        <div className="lp-wrap">
          <h2>Ready to order?</h2>
          <p>Choose your bags now. We confirm by phone or WhatsApp, and you pay when the order is confirmed.</p>
          <div className="lp-cta lp-center">
            <a className="btn accent lp-big" href={shopUrl}>Order online →</a>
            {wa && <a className="btn lp-ghost lp-big" href={wa} target="_blank" rel="noreferrer">💬 WhatsApp</a>}
          </div>
        </div>
      </section>

      <section id="ask" className="lp-section">
        <div className="lp-wrap" style={{ maxWidth: 720 }}>
          <div className="lp-head"><h2>Ask us anything</h2><p>Prices for a big order, delivery, or a problem with a bag. We answer on WhatsApp or by email.</p></div>
          <div className="card"><ContactForm code={SHOP} /></div>
        </div>
      </section>

      <footer id="contact" className="lp-foot">
        <div className="lp-wrap lp-foot-grid">
          <div><Logo /><p>Quality animal feed from our mill in Nairobi, Kenya.</p></div>
          <div>
            <b>Mogadishu</b>
            {contact?.address && <p>{contact.address}</p>}
            {contact?.phone && <p><a href={`tel:${contact.phone.replace(/[^\d+]/g, "")}`}>{contact.phone}</a></p>}
            {contact?.email && <p><a href={`mailto:${contact.email}`}>{contact.email}</a></p>}
            {wa && <p><a href={wa} target="_blank" rel="noreferrer">WhatsApp</a></p>}
          </div>
          <div>
            <b>Shop</b>
            <p><a href={shopUrl}>Order online</a></p>
            <p><a href={`${shopUrl}/join`}>Your own customer page</a></p>
            <p><a href="#ask">Ask a question</a></p>
          </div>
        </div>
        <div className="lp-wrap lp-foot-end">
          <span>© {new Date().getFullYear()} Henix Feeds Ltd</span>
          <Link href="/login">Staff login</Link>
        </div>
      </footer>

      {/* on a phone the order button stays in reach */}
      <a className="lp-sticky btn accent" href={shopUrl}>🛒 Order online</a>
    </div>
  );
}
