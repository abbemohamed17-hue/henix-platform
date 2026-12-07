import Link from "next/link";
import { CopyBox } from "@/components/CopyBox";
import { Shell } from "@/components/Shell";
import { WaSend } from "@/components/WaSend";
import { appUrl } from "@/lib/format";
import { qrSvg } from "@/lib/qr";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

/** Everything staff need to bring customers to the web shop. */
export default async function WebshopPage() {
  const c = await ctx({ roles: ["owner", "sales_clerk"] });
  const { me } = c;
  const sb = await supabaseServer();
  const { data: staff } = me.staff_id ? await sb.from("staff_names").select("staff_no").eq("id", me.staff_id).maybeSingle() : { data: null };
  const code = me.branch.code.toLowerCase();
  const shopUrl = `${appUrl()}/shop/${code}`;
  const myUrl = staff?.staff_no ? `${shopUrl}?ref=${staff.staff_no}` : shopUrl;
  const svg = await qrSvg(myUrl);
  const button = `<a href="${shopUrl}" target="_blank" rel="noopener" style="display:inline-block;background:#1F5132;color:#fff;padding:14px 26px;border-radius:10px;font:600 18px sans-serif;text-decoration:none">🛒 Order Henix feed online</a>`;
  const message = `Henix Feeds ${me.branch.name}: order poultry, layers, kienyeji and dairy feed online. Choose your bags, send the order, and we deliver. ${myUrl}`;

  return (
    <Shell ctx={c} title="Web shop" back="/">
      <div className="card">
        <h2>Your shop link</h2>
        <p className="small muted">Customers open it, put bags in the basket and send the order. It appears under Orders as a new order{staff?.staff_no ? ", with your name as seller" : ""}.</p>
        <CopyBox text={myUrl} />
        <div className="row" style={{ marginTop: 10 }}>
          <a className="btn" target="_blank" href={shopUrl}>Open the shop</a>
          <Link className="btn secondary" href="/webshop/poster">Print poster with QR code</Link>
        </div>
      </div>
      <div className="card">
        <h2>Share on WhatsApp</h2>
        <p className="small muted">Send to one customer, or leave the number empty and pick a group or your Status.</p>
        <WaSend text={message} label="Share the shop" />
      </div>
      <div className="card" style={{ textAlign: "center" }}>
        <h2>QR code</h2>
        <div className="qr" dangerouslySetInnerHTML={{ __html: svg }} />
        <p className="small muted">Customers scan it with the phone camera and the shop opens.</p>
      </div>
      <div className="card">
        <h2>Button for the Henix website</h2>
        <p className="small muted">Give this code to whoever runs henixgroup.co.ke. In WordPress: add a "Custom HTML" block and paste it.</p>
        <div style={{ margin: "8px 0 12px" }} dangerouslySetInnerHTML={{ __html: button }} />
        <CopyBox text={button} rows={4} />
      </div>
    </Shell>
  );
}
