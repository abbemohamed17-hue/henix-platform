import Link from "next/link";
import type { ReactNode } from "react";
import { logout, setBranch, setLocale } from "@/app/actions/common";
import type { Me } from "@/lib/session";
import { SOMALI_ENABLED, type Locale, type T } from "@/lib/i18n";
import { formatMinor } from "@/lib/money";

export const HENIX_LOGO = "https://henixgroup.co.ke/wp-content/uploads/2024/01/henix-green.png";

export function Logo() {
  return (
    <span className="logo">
      {/* Henix's own logo, served from their website (henixgroup.co.ke) */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={HENIX_LOGO} alt="Henix" height={26} />
    </span>
  );
}

export function LangSwitch({ locale, t }: { locale: "so" | "en"; t: T }) {
  if (!SOMALI_ENABLED) return null;
  const other = locale === "so" ? "en" : "so";
  return (
    <form action={setLocale}>
      <input type="hidden" name="locale" value={other} />
      <button className="lang" type="submit">{other === "en" ? t("lang.en") : t("lang.so")}</button>
    </form>
  );
}

/** Green header with the branch and the screen title, Somali/English switch. */
export function Shell({ ctx, title, children, back }: {
  ctx: { me: Me; t: T; locale: Locale }; title: string; children: ReactNode; back?: string;
}) {
  const { me, t, locale } = ctx;
  return (
    <>
      <header className="header">
        <div className="header-row">
          <div>
            <Link href="/" className="branch">
              <Logo /> · {me.branch.name}
            </Link>
            <div className="title">{title}</div>
          </div>
          <div className="row" style={{ justifyContent: "flex-end" }}>
            {me.branches.length > 1 && (
              <form action={setBranch} className="row">
                <select name="branch" defaultValue={me.branch.id} aria-label={t("common.branch")}>
                  {me.branches.map((b) => <option key={b.id} value={b.id}>{b.code}</option>)}
                </select>
                <button className="lang" type="submit">{t("common.show")}</button>
              </form>
            )}
            <LangSwitch locale={locale} t={t} />
          </div>
        </div>
      </header>
      <main>
        {back && <Link className="nav-back no-print" href={back}>← {t("common.back")}</Link>}
        {children}
        <form action={logout} className="no-print" style={{ marginTop: 24 }}>
          <span className="muted small">{me.full_name} · {t(`role.${me.role}` as never)} </span>
          <button className="btn small secondary" type="submit">{t("common.logout")}</button>
        </form>
      </main>
    </>
  );
}

export function Flash({ sp }: { sp: Record<string, string | string[] | undefined> }) {
  const ok = sp.ok ? String(sp.ok) : null;
  const err = sp.err ? String(sp.err) : null;
  return (
    <>
      {ok && <div className="notice ok" role="status">{ok}</div>}
      {err && <div className="notice warn" role="alert">{err}</div>}
    </>
  );
}

export function Money({ minor, currency }: { minor: number | string | null | undefined; currency: string }) {
  return <span className="nowrap">{formatMinor(minor ?? 0, currency)}</span>;
}

const STEPS = ["new", "confirmed", "loaded", "delivered", "paid"] as const;
export function StatusSteps({ status, t }: { status: string; t: T }) {
  const at = STEPS.indexOf(status as (typeof STEPS)[number]);
  return (
    <div className="steps" aria-label={t("common.status")}>
      {STEPS.map((s, i) => (
        <div key={s} className={`step ${i <= at ? "done" : ""}`}>
          <div className="dot">{i <= at ? "✓" : i + 1}</div>
          {t(`status.${s}` as never)}
        </div>
      ))}
    </div>
  );
}

export function StatusBadge({ status, t }: { status: string; t: T }) {
  const cls = status === "new" ? "warn" : status === "paid" || status === "delivered" ? "ok" : "";
  return <span className={`badge ${cls}`}>{t(`status.${status}` as never)}</span>;
}
