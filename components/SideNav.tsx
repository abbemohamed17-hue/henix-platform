"use client";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

export type NavItem = { href: string; label: string; icon: string; group: string };

const isActive = (href: string, path: string, tab: string | null) => {
  if (href === "/") return path === "/";
  const [p, q] = href.split("?");
  if (q === "tab=invoices" && path.startsWith("/invoices/")) return true;
  if (q) return path === p && `tab=${tab}` === q;
  return path === p || (path.startsWith(p + "/") && p !== "/stock");
};

/** Left sidebar on a computer; on a phone a drawer plus a bottom tab bar with Home and the 4 most used screens (the menu button sits top left). */
export function SideNav({ items, groups, tabs, brand, footer, labels = { home: "Home", open: "Open menu", close: "Close menu" } }: {
  items: NavItem[]; groups: [string, string][]; tabs: string[]; brand: React.ReactNode; footer: React.ReactNode;
  labels?: { home: string; open: string; close: string };
}) {
  const path = usePathname();
  const tab = useSearchParams().get("tab");
  const [open, setOpen] = useState(false);
  // oxlint-disable-next-line react/set-state-in-effect -- close the drawer after navigation
  useEffect(() => setOpen(false), [path, tab]);
  useEffect(() => { document.body.style.overflow = open ? "hidden" : ""; }, [open]);

  const link = (m: NavItem) => (
    <Link key={m.href} href={m.href} className={`nav-item ${isActive(m.href, path, tab) ? "on" : ""}`}>
      <span className="nav-icon" aria-hidden><Icon name={m.icon} size={18} /></span><span>{m.label}</span>
    </Link>
  );
  const tabItems = tabs.map((h) => items.find((m) => m.href === h)).filter(Boolean) as NavItem[];

  return (
    <>
      <button type="button" className="menu-btn no-print" aria-label={labels.open} onClick={() => setOpen(true)}>
        <span /><span /><span />
      </button>
      {open && <div className="scrim no-print" onClick={() => setOpen(false)} />}
      <aside className={`sidebar no-print ${open ? "open" : ""}`} aria-label="Main menu">
        <div className="side-brand">{brand}
          <button type="button" className="side-close" aria-label={labels.close} onClick={() => setOpen(false)}>×</button>
        </div>
        <nav className="side-scroll">
          {link({ href: "/", label: labels.home, icon: "home", group: "" })}
          {groups.map(([g, title]) => {
            const list = items.filter((m) => m.group === g);
            if (!list.length) return null;
            return <div key={g} className="nav-group"><p className="nav-title">{title}</p>{list.map(link)}</div>;
          })}
        </nav>
        <div className="side-foot">{footer}</div>
      </aside>
      <nav className="tabbar no-print" aria-label="Quick menu">
        <Link href="/" className={`tab ${path === "/" ? "on" : ""}`}><Icon name="home" size={20} />{labels.home}</Link>
        {tabItems.map((m) => (
          <Link key={m.href} href={m.href} className={`tab ${isActive(m.href, path, tab) ? "on" : ""}`}>
            <Icon name={m.icon} size={20} />{m.label.split(" ")[0]}
          </Link>
        ))}
      </nav>
    </>
  );
}
