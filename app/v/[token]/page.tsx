import type { Metadata } from "next";
import { BrandColors, LangSwitch, Logo } from "@/components/Shell";
import { brandT, HENIX_BRAND } from "@/lib/company";
import { publicBrand } from "@/lib/company-server";
import { fmtDate, pname } from "@/lib/format";
import { clientIp } from "@/lib/ip";
import { getLocale, getT } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  return { title: `${(await publicBrand("lot", (await params).token)).short_name} · check your feed`, robots: { index: false, follow: false } };
}

const HENIX_PHONE = "+254746818815";

type Verify =
  | { state: "limited" | "unknown" }
  | { state: "genuine"; product: string; product_so: string | null; bag_size_kg: number; lot_no: string; produced_on: string; best_before: string };

/** Public page behind the QR on a bag label: genuine or not, and the lot's own details only. */
export default async function VerifyLot({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [t0, locale] = [await getT(), await getLocale()];
  const { data } = await supabaseAdmin().rpc("verify_lot", { p_token: token, p_ip: await clientIp() });
  const v = (data ?? { state: "unknown" }) as Verify;
  const brand = v.state === "limited" ? HENIX_BRAND : await publicBrand("lot", token);
  const t = brandT(t0, brand);
  const isHenix = brand.name === HENIX_BRAND.name;
  const phone = isHenix ? HENIX_PHONE : (brand.phone ?? brand.whatsapp);
  const phoneText = isHenix ? "+254 746 818 815" : (phone ?? "");
  const today = new Date().toISOString().slice(0, 10);

  return (<>
    <header className="header">
      <BrandColors brand={brand} /><div className="header-row"><div><Logo brand={brand} /><div className="branch">{t("verify.title")}</div></div><LangSwitch locale={locale} t={t} /></div>
    </header>
    <main style={{ maxWidth: 560 }}>
      {v.state === "limited" && <div className="notice warn">{t("public.too_many")}</div>}
      {v.state === "unknown" && (
        <div className="card">
          <div className="notice warn" role="alert"><b>{t("verify.not_genuine")}</b></div>
          <p>{t("verify.not_genuine_note")}</p>
          {phone && <a className="btn block" href={`tel:${phone}`}>{t("verify.call")} · {phoneText}</a>}
        </div>
      )}
      {v.state === "genuine" && (
        <div className="card">
          <div className="notice ok" role="status" style={{ fontSize: "1.2rem" }}><b>✓ {t("verify.genuine")}</b></div>
          <p className="muted">{t("verify.genuine_note")}</p>
          <table>
            <tbody>
              <tr><td>{t("verify.product")}</td><td className="right"><b>{pname({ name: v.product, name_so: v.product_so }, locale)}</b></td></tr>
              <tr><td>{t("verify.bag_size")}</td><td className="right"><b>{Number(v.bag_size_kg)} kg</b></td></tr>
              <tr><td>{t("verify.lot")}</td><td className="right"><b>{v.lot_no}</b></td></tr>
              <tr><td>{t("verify.made")}</td><td className="right"><b>{fmtDate(v.produced_on)}</b></td></tr>
              <tr><td>{t("verify.best_before")}</td><td className="right"><b>{fmtDate(v.best_before)}</b></td></tr>
            </tbody>
          </table>
          {v.best_before < today && <div className="notice warn" style={{ marginTop: 12 }}>{t("verify.expired")}</div>}
          {phone && <a className="btn secondary block" style={{ marginTop: 14 }} href={`tel:${phone}`}>{t("verify.call")} · {phoneText}</a>}
        </div>
      )}
      <p className="small muted" style={{ textAlign: "center", marginTop: 16 }}>{t("verify.company")}</p>
    </main>
  </>);
}
