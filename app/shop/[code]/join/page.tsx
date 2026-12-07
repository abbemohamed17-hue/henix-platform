import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Logo } from "@/components/Shell";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { JoinForm } from "./JoinForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Henix Feeds: create your customer page", robots: { index: false, follow: false } };
type Contact = { code: string; name: string; whatsapp: string | null; address: string | null; phone: string | null };

export default async function JoinPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const { data } = await supabaseAdmin().rpc("public_branch_contact", { p_code: code });
  const b = data as Contact | null;
  if (!b) notFound();
  return (
    <div className="shop">
      <header className="shop-top"><div className="shop-top-row"><Logo /><span className="shop-loc">📍 {b.name}</span></div></header>
      <main style={{ maxWidth: 560 }}>
        <section className="shop-hero">
          <h1>Your own Henix page</h1>
          <p>Sign up once with your WhatsApp number. You get a private page where you order feed in a few taps,
            see all your orders and follow them until delivery. Henix confirms every order on WhatsApp.</p>
        </section>
        <JoinForm code={b.code} branch={b.name} whatsapp={b.whatsapp} />
        <p className="small muted" style={{ marginTop: 16 }}>
          <a href={`/shop/${b.code.toLowerCase()}`}>Just want to order once? Go to the web shop.</a>
        </p>
        <footer className="shop-foot">Henix Feeds {b.name}{b.address ? ` · ${b.address}` : ""}{b.phone ? ` · ${b.phone}` : ""}</footer>
      </main>
    </div>
  );
}
