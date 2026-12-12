import type { Metadata } from "next";
import Link from "next/link";
import { ContactForm } from "@/components/ContactForm";
import { notFound } from "next/navigation";
import { BrandColors, Logo } from "@/components/Shell";
import { publicBrand } from "@/lib/company-server";
import { HENIX_BRAND } from "@/lib/company";

import { one, type SP } from "@/lib/flash";
import { appUrl } from "@/lib/format";
import { clientIp } from "@/lib/ip";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { Shop, type ShopProduct } from "./Shop";

export const dynamic = "force-dynamic";
type ShopData = { code: string; name: string; currency: string; whatsapp: string | null; products: ShopProduct[]; title: string | null; text: string | null; promises: string | null };

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const { code } = await params;
  const { data } = await supabaseAdmin().rpc("public_shop", { p_code: code });
  const brand = await publicBrand("shop", code);
  const name = (data as ShopData | null)?.name ?? brand.short_name;
  const title = `${brand.name} ${name}: order animal feed online`;
  const description = `Poultry, layers, kienyeji and camel feed in ${name}. Order online, delivery or pickup.`;
  const url = `${appUrl()}/shop/${code.toLowerCase()}`;
  return { title, description, robots: { index: true, follow: true }, alternates: { canonical: url }, openGraph: { title, description, url, siteName: brand.name, type: "website" },
    twitter: { card: "summary_large_image", title, description } };
}

export default async function ShopPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: SP }) {
  const { code } = await params;
  const sp = await searchParams;
  const admin = supabaseAdmin();
  const { data: allowed } = await admin.rpc("rate_limit_hit", { p_key: `shop-view:${await clientIp()}`, p_max: 300, p_window_seconds: 600 });
  if (!allowed) return <main style={{ maxWidth: 560 }}><div className="notice warn">Too many visits from this phone. Please wait a few minutes.</div></main>;
  const [{ data }, { data: contactData }] = await Promise.all([
    admin.rpc("public_shop", { p_code: code }),
    admin.rpc("public_branch_contact", { p_code: code }),
  ]);
  const shop = data as ShopData | null;
  const brand = shop ? await publicBrand("shop", code) : HENIX_BRAND;
  // WhatsApp, address and phone come from Branch settings; the WhatsApp button can be switched off there.
  const contact = contactData as { whatsapp: string | null; address: string | null; phone: string | null; email: string | null } | null;
  if (!shop) notFound();
  return (
    <div className="shop">
      <header className="shop-top"><BrandColors brand={brand} /><div className="shop-top-row"><Logo brand={brand} /><span className="shop-loc">📍 {shop.name}</span></div></header>
      <main>
        <Shop code={shop.code} branch={shop.name} products={shop.products} refCode={one(sp.ref).slice(0, 20)} add={one(sp.add).slice(0, 40)} whatsapp={contact ? contact.whatsapp : shop.whatsapp}
          texts={{ title: shop.title, text: shop.text, promises: shop.promises }} company={brand.short_name} />
        <div className="card" style={{ marginTop: 16, textAlign: "center" }}>
          <b>Buy from us often?</b> <a href={`/shop/${shop.code.toLowerCase()}/join`}>Create your own {brand.short_name} page</a> with your WhatsApp number: order in a few taps and follow all your orders.
        </div>
        <details className="card" style={{ marginTop: 16 }}>
          <summary><b>Have a question or a problem?</b> Write to us here.</summary>
          <div style={{ marginTop: 12 }}><ContactForm code={shop.code.toLowerCase()} /></div>
        </details>
        <footer className="shop-foot">
          {brand.name === HENIX_BRAND.name ? <><Link href="/feeds">Henix Feeds</Link> · Quality animal feed from our mill in Nairobi, Kenya</> : <>{brand.name}</>}
          {contact && (contact.address || contact.phone || contact.email) && (
            <div>{[contact.address, contact.phone, contact.email].filter(Boolean).join(" · ")}</div>
          )}
        </footer>
      </main>
    </div>
  );
}
