import Link from "next/link";
import { Icon } from "@/components/Icon";
import { GROUPS, META, menuFor } from "@/lib/menu";
import type { Ctx } from "@/lib/session";
import { MENU_DESC } from "@/lib/i18n/screens";
import { translator, type Locale, type T } from "@/lib/i18n";

/** The module's one-line description in the user's language (English is the source in lib/menu.ts). */
export const menuDesc = (href: string, locale: Locale) =>
  (locale !== "en" ? MENU_DESC[locale][href] : undefined) ?? META[href]?.desc ?? "";

/** The home screen modules: grouped cards with an icon and one line on what each does. */
export function Modules({ c }: { c: Ctx }) {
  const items = menuFor(c.me);
  return (
    <section className="section">
      <p className="eyebrow">{c.t("home.modules_eyebrow")}</p>
      <h2 className="section-title">{c.t("home.modules_title")}</h2>
      {GROUPS.map((g) => {
        const list = items.filter((m) => (META[m.href]?.group ?? "Admin") === g);
        if (!list.length) return null;
        return (
          <div key={g} className="module-group">
            <h3 className="group-title">{c.t(`group.${g}`)}</h3>
            <div className="modules">
              {list.map((m) => (
                <Link key={m.href + m.key} href={m.href} className="module">
                  <span className="module-icon" aria-hidden><Icon name={META[m.href]?.icon ?? "grid"} size={20} /></span>
                  <span className="module-text">
                    <b>{c.t(m.key)}</b>
                    {META[m.href] && <small>{menuDesc(m.href, c.locale)}</small>}
                  </span>
                </Link>
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}

export type Attention = { tag: string; title: string; note?: string; href: string; action: string; tone?: "warn" | "bad" };

/** "Needs attention": what someone has to act on now, each with one button. */
export function NeedsAttention({ items, t = translator("en") }: { items: Attention[]; t?: T }) {
  return (
    <div className="panel" id="attention">
      <div className="panel-head"><b>{t("attn.title")}</b><span className="badge">{items.length}</span></div>
      {items.length === 0 && <p className="muted" style={{ margin: 0 }}>{t("attn.clear")}</p>}
      {items.map((a, i) => (
        <div key={i} className="attn">
          <span className={`attn-tag ${a.tone ?? "warn"}`}>{a.tag}</span>
          <div className="attn-body"><b>{a.title}</b>{a.note && <small>{a.note}</small>}</div>
          <Link className="btn small secondary" href={a.href}>{a.action}</Link>
        </div>
      ))}
    </div>
  );
}

export function greeting(name: string, t: T = translator("en")) {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Africa/Mogadishu" }).format(new Date()));
  return t(h < 12 ? "greet.morning" : h < 17 ? "greet.afternoon" : "greet.evening", { name: name.split(" ")[0] });
}
