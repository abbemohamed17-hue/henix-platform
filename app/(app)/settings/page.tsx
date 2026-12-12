import { Flash, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { appUrl } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { saveBranchSettings, saveCompanySettings } from "./actions";
import { brandOf, type Brand } from "@/lib/company";

type BranchRow = { id: string; code: string; name: string; address: string | null; email: string | null; phone: string | null;
  whatsapp_number: string | null; whatsapp_enabled: boolean | null };

export default async function SettingsPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner"] });
  const { me } = c;
  const sb = await supabaseServer();
  const [{ data }, { data: co }] = await Promise.all([
    sb.from("branches").select("id, code, name, address, email, phone, whatsapp_number, whatsapp_enabled").eq("id", me.branch.id).maybeSingle(),
    sb.from("companies").select("name, short_name, logo_url, primary_color, accent_color, phone, whatsapp").maybeSingle(),
  ]);
  const company: Brand = co ? brandOf(co as Partial<Brand>) : me.company;
  const b = data as BranchRow | null;
  if (!b) return null;
  const shop = `${appUrl()}/shop/${b.code.toLowerCase()}`;
  return (
    <Shell ctx={c} title="Branch settings" back="/">
      <Flash sp={await searchParams} />
      <div className="notice info">
        These details are for <b>{b.name}</b> ({b.code}). Customers see them in the web shop and on their own page.
        To change another branch, pick it in the top bar first.
      </div>
      <form action={saveBranchSettings} className="card">
        <div className="form-grid">
          <div className="field"><label>Branch name</label><input name="name" required maxLength={80} defaultValue={b.name} /></div>
          <div className="field"><label>Address</label><input name="address" maxLength={200} defaultValue={b.address ?? ""} placeholder="District, street, landmark" /></div>
          <div className="field"><label>Email</label><input name="email" type="email" maxLength={120} defaultValue={b.email ?? ""} /></div>
          <div className="field"><label>Phone</label><input name="phone" inputMode="tel" maxLength={30} defaultValue={b.phone ?? ""} placeholder="+252 61 ..." /></div>
          <div className="field"><label>WhatsApp number for orders</label><input name="whatsapp_number" inputMode="tel" maxLength={30} defaultValue={b.whatsapp_number ?? ""} placeholder="+252 61 ..." /></div>
        </div>
        <label className="row" style={{ gap: 8, margin: "8px 0 14px" }}>
          <input type="checkbox" name="whatsapp_enabled" defaultChecked={b.whatsapp_enabled ?? true} style={{ width: "auto" }} />
          Show the WhatsApp button in the web shop and on customer pages
        </label>
        <button className="btn accent" type="submit">Save</button>
      </form>
      <form action={saveCompanySettings} className="card" id="company">
        <h2>{c.t("company.title")}</h2>
        <p className="small muted">{c.t("company.help")}</p>
        <div className="form-grid">
          <div className="field"><label>Company name (on documents)</label><input name="company_name" required maxLength={80} defaultValue={company.name} /></div>
          <div className="field"><label>Short name (in the app bar)</label><input name="short_name" required maxLength={30} defaultValue={company.short_name} /></div>
          <div className="field"><label>Logo address (https://…, PNG)</label><input name="logo_url" type="url" maxLength={400} defaultValue={company.logo_url ?? ""} placeholder="https://example.com/logo.png" /></div>
          <div className="field"><label>Main colour</label><input name="primary_color" type="color" defaultValue={company.primary_color} /></div>
          <div className="field"><label>Accent colour</label><input name="accent_color" type="color" defaultValue={company.accent_color} /></div>
          <div className="field"><label>Company phone</label><input name="company_phone" inputMode="tel" maxLength={30} defaultValue={company.phone ?? ""} placeholder="+254 7..." /></div>
          <div className="field"><label>Company WhatsApp</label><input name="company_whatsapp" inputMode="tel" maxLength={30} defaultValue={company.whatsapp ?? ""} placeholder="+254 7..." /></div>
        </div>
        {company.logo_url && <p className="small">Logo now: {/* eslint-disable-next-line @next/next/no-img-element */}<img src={company.logo_url} alt="" style={{ height: 30, verticalAlign: "middle" }} /></p>}
        <button className="btn accent" type="submit">{c.t("common.save")}</button>
      </form>
      <div className="card">
        <h2>Where customers order</h2>
        <p className="small">Web shop: <a href={shop} target="_blank">{shop}</a></p>
        <p className="small">Customer sign-up (they get their own page and connect WhatsApp): <a href={`${shop}/join`} target="_blank">{shop}/join</a></p>
        <p className="small muted">Share either link on WhatsApp. Orders land in Orders as new; the bags leave stock when the order is dispatched, like every other order.</p>
      </div>
    </Shell>
  );
}
