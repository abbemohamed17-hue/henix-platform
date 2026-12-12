import Link from "next/link";
import { Icon } from "@/components/Icon";
import { Suspense, type CSSProperties, type ReactNode } from "react";
import { SideNav, type NavItem } from "./SideNav";
import { META, menuFor } from "@/lib/menu";
import { logout, setLocale } from "@/app/actions/common";
import { BranchSwitch } from "./BranchSwitch";
import { InstallLink } from "./InstallApp";
import { branchRole, branchShort, branchTitle } from "@/lib/branding";
import type { Me } from "@/lib/session";
import { LOCALES, LOCALE_NAMES, LOCALE_SHORT, type Locale, type T } from "@/lib/i18n";
import { formatMinor } from "@/lib/money";
import { supabaseServer } from "@/lib/supabase/server";
import { brandStyle, HENIX_BRAND, type Brand } from "@/lib/company";
import { OfflineBar } from "./offline/OfflineBar";
import { offlineLabels } from "./offline/labels";

export const HENIX_LOGO = HENIX_BRAND.logo_url!;

/** The company's logo (Henix by default). A company without a logo shows its short name. */
export function Logo({ brand = HENIX_BRAND }: { brand?: Brand }) {
  return (
    <span className="logo">
      {brand.logo_url
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={brand.logo_url} alt={brand.short_name} height={26} />
        : <b className="logo-text">{brand.short_name}</b>}
    </span>
  );
}

/** Public pages: the company's colours for the whole page (renders nothing for Henix). Colours are checked hex values. */
export function BrandColors({ brand }: { brand: Brand }) {
  const style = brandStyle(brand);
  if (!style) return null;
  return <style>{`:root{${Object.entries(style).map(([k, v]) => `${k}:${v}`).join(";")}}`}</style>;
}

/** Small language switch for public pages (customers, drivers, login). Logged-in staff pick
 *  their language under My account; this switch also saves it there when someone is logged in. */
export function LangSwitch({ locale, t }: { locale: Locale; t: T }) {
  return (
    <form action={setLocale} className="lang-switch no-print" aria-label={t("lang.choose")}>
      {LOCALES.map((l) => (
        <button key={l} className={`lang${l === locale ? " on" : ""}`} type="submit" name="locale" value={l}
          aria-pressed={l === locale} title={LOCALE_NAMES[l]}>{LOCALE_SHORT[l]}</button>
      ))}
    </form>
  );
}

const GROUP_KEYS = ["Sell", "Stock", "Mill", "Ops", "Money", "People", "Admin"] as const;
const TAB_ORDER = ["/counter", "/mill/intake", "/orders", "/money?tab=invoices", "/mill/production", "/stock", "/jobs", "/receipts", "/log", "/me"];

/** App frame: left sidebar (drawer + bottom tabs on a phone), slim top bar, then the page. */
export async function Shell({ ctx, title, children, back, hideTitle }: {
  ctx: { me: Me; t: T; locale: Locale }; title: string; children: ReactNode; back?: string; hideTitle?: boolean;
}) {
  const { me, t } = ctx;
  const alerts = me.role === "owner" || me.role === "sales_clerk"
    ? (await (await supabaseServer()).from("inbox_items").select("id", { count: "exact", head: true }).eq("branch_id", me.branch.id).eq("status", "new")).count ?? 0
    : 0;
  const items: NavItem[] = menuFor(me).map((m) => ({
    href: m.href, label: t(m.key), icon: META[m.href]?.icon ?? "grid", group: META[m.href]?.group ?? "Admin",
  }));
  const tabs = TAB_ORDER.filter((h) => items.some((m) => m.href === h)).slice(0, 4);
  const brand = <Link href="/" className="side-logo"><span className="side-mark"><Logo brand={me.company} /></span><span><b>{me.company.short_name}</b><small className="side-branch-name">{branchShort(me.branch)}</small><small>{branchRole(me.branch)}</small></span></Link>;
  const switchList = me.branches.map((b) => ({ id: b.id, title: branchTitle(b, me.company.short_name), short: branchShort(b), kind: b.kind }));
  const newItems = [
    ["/counter", "🧾", t("new.sale")], ["/orders/new", "📦", t("new.order")], ["/quotes?new=1", "📝", t("new.quote")], ["/service", "🚨", t("new.problem")],
    ["/log#write", "📓", t("new.log")], ["/mill/intake", "⚖️", t("new.intake")], ["/waste", "🗑️", t("new.waste")],
  ].filter(([h]) => h.startsWith("/orders/new") ? items.some((m) => m.href === "/orders") : items.some((m) => m.href === h.split(/[#?]/)[0]));
  const footer = (
    <>
      <Link href="/account" className="me-chip" title={t("account.title")}><span className="avatar">{me.full_name.slice(0, 1).toUpperCase()}</span>
        <span><b>{me.full_name}</b><small>{t(`role.${me.role}` as never)}</small></span></Link>
      {me.branches.length > 1 && <BranchSwitch branches={switchList} current={me.branch.id} className="side-switch" />}
      <InstallLink className="btn small secondary block install-link" />
      <form action={logout}><button className="btn small secondary block" type="submit">{t("common.logout")}</button></form>
    </>
  );
  return (
    <div className={`app kind-${me.branch.kind}`} style={brandStyle(me.company) as CSSProperties | undefined}>
      <Suspense fallback={null}><SideNav items={items} groups={GROUP_KEYS.map((g) => [g, t(`group.${g}`)] as [string, string])} tabs={tabs} brand={brand} footer={footer}
        labels={{ home: t("common.home"), open: t("shell.open_menu"), close: t("shell.close_menu") }} /></Suspense>
      <div className="app-main">
        <header className="topbar no-print">
          <span className="topbar-logo"><Link href="/" className="topbar-brand" aria-label={branchTitle(me.branch, me.company.short_name)}><Logo brand={me.company} /><b>{branchShort(me.branch)}</b></Link></span>
          {newItems.length > 0 && (
            <details className="new-menu">
              <summary className="btn small">＋<span className="new-label"> {t("new.button")}</span></summary>
              <div className="new-pop">{newItems.map(([h, i, l]) => <Link key={h} href={h}><span aria-hidden>{i}</span>{l}</Link>)}</div>
            </details>
          )}
          <form action="/search" className="top-search" role="search">
            <input name="q" placeholder={t("shell.search_hint")} aria-label={t("common.search")} />
          </form>
          <Link href="/search" className="icon-btn search-mobile" aria-label={t("common.search")}><Icon name="search" size={18} /></Link>
          <Link href={me.role === "owner" || me.role === "sales_clerk" ? "/inbox" : "/#attention"} className="icon-btn bell" aria-label={alerts ? t("shell.inbox_new", { n: alerts }) : t("menu.inbox")}><Icon name="bell" size={18} />{alerts > 0 && <span className="bell-count">{alerts > 99 ? "99+" : alerts}</span>}</Link>
          {me.branches.length > 1 ? <BranchSwitch branches={switchList} current={me.branch.id} className="branch-switch" /> : <span className="branch-pill">{branchTitle(me.branch, me.company.short_name)}</span>}
          <Link href="/account" className="top-user" title={t("account.title")}><span className="avatar">{me.full_name.slice(0, 1).toUpperCase()}</span>
            <span className="top-user-text"><b>{me.full_name}</b><small>{t(`role.${me.role}` as never)}</small></span></Link>
          <form action={logout} className="top-logout"><button className="btn small secondary" type="submit">{t("common.logout")}</button></form>
        </header>
        <main>
          {back && <Link className="nav-back no-print" href={back}>← {t("common.back")}</Link>}
          {!hideTitle && (
            <div className="page-head">
              <p className="eyebrow">{me.branch.name}</p>
              <h1>{title}</h1>
            </div>
          )}
          {(me.role === "owner" || me.role === "sales_clerk") && <OfflineBar userId={me.id} labels={offlineLabels(t)} />}
          {children}
        </main>
      </div>
    </div>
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
