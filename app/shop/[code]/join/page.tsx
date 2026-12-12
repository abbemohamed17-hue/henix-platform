import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BrandColors, Logo } from "@/components/Shell";
import { publicBrand } from "@/lib/company-server";

import { supabaseAdmin } from "@/lib/supabase/admin";
import { JoinForm } from "./JoinForm";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  return { title: `${(await publicBrand("shop", (await params).code)).name}: create your customer page`, robots: { index: false, follow: false } };
}
type Contact = { code: string; name: string; whatsapp: string | null; address: string | null; phone: string | null };

export default async function JoinPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const { data } = await supabaseAdmin().rpc("public_branch_contact", { p_code: code });
  const b = data as Contact | null;
  if (!b) notFound();
  const brand = await publicBrand("shop", code);
  return (
    <div className="shop">
      <header className="shop-top"><BrandColors brand={brand} /><div className="shop-top-row"><Logo brand={brand} /><span className="shop-loc">📍 {b.name}</span></div></header>
      <main style={{ maxWidth: 560 }}>
        <section className="shop-hero">
          <h1>Your own {brand.short_name} page</h1>
          <p>Sign up once with your WhatsApp number. You get a private page where you order feed in a few taps,
            see all your orders and follow them until delivery. {brand.short_name} confirms every order on WhatsApp.</p>
        </section>
        <JoinForm code={b.code} branch={b.name} whatsapp={b.whatsapp} company={brand.short_name} />
        <p className="small muted" style={{ marginTop: 16 }}>
          <a href={`/shop/${b.code.toLowerCase()}`}>Just want to order once? Go to the web shop.</a>
        </p>
        <footer className="shop-foot">{brand.name} {b.name}{b.address ? ` · ${b.address}` : ""}{b.phone ? ` · ${b.phone}` : ""}</footer>
      </main>
    </div>
  );
}
