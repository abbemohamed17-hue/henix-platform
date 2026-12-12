import Link from "next/link";
import { PrintButton } from "@/components/PrintButton";
import { ProductArt } from "@/components/ProductArt";
import { appUrl } from "@/lib/format";
import { qrSvg } from "@/lib/qr";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

/** A4 poster for the shop, counter or truck: logo, products, big QR code. */
export default async function PosterPage() {
  const { me } = await ctx({ roles: ["owner", "sales_clerk"] });
  const sb = await supabaseServer();
  const { data: prods } = await sb.from("stock_available").select("product_id, name, bag_size_kg").eq("branch_id", me.branch.id).order("name").limit(6);
  const url = `${appUrl()}/shop/${me.branch.code.toLowerCase()}`;
  const svg = await qrSvg(url);
  return (
    <div className="poster-wrap">
      <div className="no-print" style={{ padding: 12, display: "flex", gap: 8 }}><PrintButton label="Print poster" /><Link className="btn secondary" href="/webshop">Back</Link></div>
      <article className="poster">
        {me.company.logo_url && <img src={me.company.logo_url} alt={me.company.short_name} className="poster-logo" />}
        <h1>Order animal feed online</h1>
        <p className="poster-sub">{me.company.name} {me.branch.name} · Delivery or pickup</p>
        <div className="poster-bags">{(prods ?? []).map((p) => <ProductArt key={p.product_id} name={p.name} kg={p.bag_size_kg} size={110} />)}</div>
        <div className="poster-qr" dangerouslySetInnerHTML={{ __html: svg }} />
        <p className="poster-scan">Scan with your phone camera</p>
        <p className="poster-url">{url.replace(/^https?:\/\//, "")}</p>
        <p className="poster-foot">Poultry · Layers · Kienyeji · Dairy</p>
      </article>
    </div>
  );
}
