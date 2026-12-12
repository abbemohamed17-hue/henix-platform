import { BrandColors, LangSwitch, Logo } from "@/components/Shell";
import { brandT, HENIX_BRAND } from "@/lib/company";
import { publicBrand } from "@/lib/company-server";
import { getLocale, getT } from "@/lib/session";
import { SOMALI_ENABLED } from "@/lib/i18n";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { one, type SP } from "@/lib/flash";
import { acceptInvite } from "./actions";
import { PasswordInput } from "@/components/PasswordInput";

export const dynamic = "force-dynamic";

export default async function InvitePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: SP }) {
  const { token } = await params;
  const [t0, locale, sp] = [await getT(), await getLocale(), await searchParams];
  const { data } = await supabaseAdmin().rpc("invite_preview", { p_token: token });
  const inv = data as null | { role: string; full_name: string; email: string | null; phone: string | null; branch: string | null; valid: boolean };
  const brand = inv ? await publicBrand("invite", token) : HENIX_BRAND;
  const t = brandT(t0, brand);
  return (
    <>
      <header className="header">
        <BrandColors brand={brand} /><div className="header-row"><Logo brand={brand} /><LangSwitch locale={locale} t={t} /></div>
      </header>
      <main style={{ maxWidth: 460 }}>
        <div className="card">
          <h1>{t("invite.title")}</h1>
          {!inv?.valid ? (
            <div className="notice warn">{t("invite.invalid")}</div>
          ) : (
            <>
              <p>{t("invite.hello")}, <b>{inv.full_name}</b>. {t("invite.role")}: <b>{t(`role.${inv.role}` as never)}</b>{inv.branch ? ` · ${inv.branch}` : ""}</p>
              {one(sp.err) && <div className="notice warn">{one(sp.err)}</div>}
              <form action={acceptInvite}>
                <input type="hidden" name="token" value={token} />
                {inv.role === "accountant" ? (
                  <div className="field"><label>{t("common.email")}</label><input value={inv.email ?? ""} readOnly /></div>
                ) : (
                  <div className="field">
                    <label htmlFor="phone">{t("common.phone")}</label>
                    <input id="phone" name="phone" inputMode="tel" defaultValue={inv.phone ?? ""} required />
                  </div>
                )}
                <div className="field">
                  <label htmlFor="pw">{t("invite.set_password")}</label>
                  <PasswordInput id="pw" name="password" minLength={8} autoComplete="new-password" required />
                </div>
                <div className="field">
                  <label htmlFor="pw2">{t("invite.password_again")}</label>
                  <PasswordInput id="pw2" name="password2" minLength={8} autoComplete="new-password" required />
                </div>
                {SOMALI_ENABLED && <div className="field">
                  <label htmlFor="lang">{t("invite.language")}</label>
                  <select id="lang" name="locale" defaultValue={locale}>
                    <option value="so">{t("lang.so")}</option>
                    <option value="en">{t("lang.en")}</option>
                  </select>
                </div>}
                <button className="btn block" type="submit">{t("invite.submit")}</button>
              </form>
            </>
          )}
        </div>
      </main>
    </>
  );
}
