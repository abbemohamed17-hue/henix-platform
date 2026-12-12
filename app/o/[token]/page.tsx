import { SubmitButton } from "@/components/SubmitButton";
import type { Metadata } from "next";
import { ProductArt } from "@/components/ProductArt";
import { BrandColors, LangSwitch, Logo, StatusSteps } from "@/components/Shell";
import { publicBrand } from "@/lib/company-server";
import { brandT, HENIX_BRAND } from "@/lib/company";

import { one, type SP } from "@/lib/flash";
import { pname } from "@/lib/format";
import { formatMinor } from "@/lib/money";
import { waLink } from "@/lib/phone";
import { getLocale, getT } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { clientIp } from "@/lib/ip";
import { submitOrder } from "./actions";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  return { title: (await publicBrand("order", (await params).token)).short_name, robots: { index: false, follow: false } };
}

type Prod = { id: string; name: string; name_so: string | null; bag_size_kg: number; price_minor: number; currency: string; stock: "in" | "low" | "out";
  tiers?: { min_bags: number; price_minor: number }[] };
type Order = { number: string; status: string; currency: string; customer_name: string; total_minor: number;
  lines: { name: string; name_so: string | null; bags: number; unit_price_minor: number }[] };
type View = { state: "open" | "ordered" | "expired"; branch: { name: string; whatsapp: string | null; currency?: string };
  products?: Prod[]; order?: Order; customer_name?: string | null };

export default async function PublicOrder({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: SP }) {
  const { token } = await params;
  const [t0, locale, sp] = [await getT(), await getLocale(), await searchParams];
  const admin = supabaseAdmin();
  const { data: allowed } = await admin.rpc("rate_limit_hit", { p_key: `view-ip:${await clientIp()}`, p_max: 120, p_window_seconds: 600 });
  const { data } = allowed ? await admin.rpc("public_order_link", { p_token: token }) : { data: null };
  const v = data as View | null;
  const brand = allowed ? await publicBrand("order", token) : HENIX_BRAND;
  const t = brandT(t0, brand);

  const header = (
    <header className="header">
      <BrandColors brand={brand} /><div className="header-row"><div><Logo brand={brand} /><div className="branch">{v?.branch.name ?? ""}</div></div><LangSwitch locale={locale} t={t} /></div>
    </header>
  );
  const waHenix = (text: string) => (v?.branch.whatsapp?.replace(/\D/g, "")
    ? <a className="btn wa block" target="_blank" href={waLink(v.branch.whatsapp, text)}>{t("public.message_henix")}</a>
    : null);

  if (!allowed) return (<>{header}<main style={{ maxWidth: 560 }}><div className="notice warn">{t("public.too_many")}</div></main></>);
  if (!v || v.state === "expired") {
    return (<>{header}<main style={{ maxWidth: 560 }}>
      <div className="card"><div className="notice warn">{t("public.expired")}</div>{v && waHenix(brand.short_name)}</div>
    </main></>);
  }

  if (v.state === "ordered" && v.order) {
    const o = v.order;
    return (<>{header}<main style={{ maxWidth: 560 }}>
      {one(sp.ok) && <div className="notice ok">{one(sp.ok)}</div>}
      <div className="card">
        <h1 style={{ fontSize: "1.2rem" }}>{o.number}</h1>
        {o.status !== "cancelled" && <StatusSteps status={o.status} t={t} />}
        <div className={`notice ${o.status === "cancelled" ? "warn" : "info"}`}>{t(`public.status_${o.status}` as never)}</div>
        <table>
          <tbody>
            {o.lines.map((l, i) => (
              <tr key={i}><td>{pname(l, locale)}</td><td className="right">{l.bags} × {formatMinor(l.unit_price_minor, o.currency)}</td></tr>
            ))}
            <tr><td><b>{t("common.total")}</b></td><td className="right"><b>{formatMinor(o.total_minor, o.currency)}</b></td></tr>
          </tbody>
        </table>
        <div style={{ marginTop: 14 }}>{waHenix(`${brand.short_name}: ${o.number}`)}</div>
      </div>
    </main></>);
  }

  return (<>{header}<main style={{ maxWidth: 560 }}>
    {one(sp.err) && <div className="notice warn">{one(sp.err)}</div>}
    <form action={submitOrder} className="card">
      <h1 style={{ fontSize: "1.2rem" }}>{t("public.title")}</h1>
      <input type="hidden" name="token" value={token} />
      <p className="muted">{t("public.pick")}</p>
      {(v.products ?? []).map((p) => (
        <div key={p.id} className="row between" style={{ padding: "10px 0", borderBottom: "1px solid #ebe7dc" }}>
          <ProductArt name={p.name} kg={p.bag_size_kg} size={52} />
          <div style={{ flex: 1 }}>
            <b>{pname(p, locale)}</b>
            <div className="small">{formatMinor(p.price_minor, p.currency)}
              {(p.tiers ?? []).map((x) => <span key={x.min_bags}> · {x.min_bags}+ {t("common.bags")}: {formatMinor(x.price_minor, p.currency)}</span>)} ·{" "}
              <span className={`badge ${p.stock === "in" ? "ok" : "warn"}`}>{p.stock === "in" ? t("stock.in") : p.stock === "low" ? t("stock.low_word") : t("stock.out")}</span>
            </div>
          </div>
          <input type="hidden" name="product_id" value={p.id} />
          <input name={`bags_${p.id}`} inputMode="numeric" placeholder="0" style={{ width: 90 }} disabled={p.stock === "out"} aria-label={t("common.bags")} />
        </div>
      ))}
      <div className="field" style={{ marginTop: 14 }}><label>{t("public.your_name")}</label><input name="name" defaultValue={v.customer_name ?? ""} required /></div>
      <div className="field"><label>{t("public.your_phone")}</label><input name="phone" inputMode="tel" required /></div>
      <SubmitButton className="btn accent block">{t("public.submit")}</SubmitButton>
      <div style={{ marginTop: 12 }}>{waHenix(brand.short_name)}</div>
    </form>
  </main></>);
}
