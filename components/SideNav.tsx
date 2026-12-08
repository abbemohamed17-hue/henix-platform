"use client";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

export type NavItem = { href: string; label: string; icon: string; group: string };

const isActive = (href: string, path: string, tab: string | null) => {
  if (href === "/") return path === "/";
  const [p, q] = href.split("?");
  if (q) return path === p && `tab=${tab}` === q;
  return path === p || (path.startsWith(p + "/") && p !== "/stock");
};

/** Left sidebar on a computer; on a phone a drawer plus a bottom tab bar with the 3 most used screens. */
export function SideNav({ items, groups, tabs, brand, footer }: {
  items: NavItem[]; groups: [string, string][]; tabs: string[]; brand: React.ReactNode; footer: React.ReactNode;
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
      <button type="button" className="menu-btn no-print" aria-label="Open menu" onClick={() => setOpen(true)}>
        <span /><span /><span />
      </button>
      {open && <div className="scrim no-print" onClick={() => setOpen(false)} />}
      <aside className={`sidebar no-print ${open ? "open" : ""}`} aria-label="Main menu">
        <div className="side-brand">{brand}
          <button type="button" className="side-close" aria-label="Close menu" onClick={() => setOpen(false)}>×</button>
        </div>
        <nav className="side-scroll">
          {link({ href: "/", label: "Home", icon: "home", group: "" })}
          {groups.map(([g, title]) => {
            const list = items.filter((m) => m.group === g);
            if (!list.length) return null;
            return <div key={g} className="nav-group"><p className="nav-title">{title}</p>{list.map(link)}</div>;
          })}
        </nav>
        <div className="side-foot">{footer}</div>
      </aside>
      <nav className="tabbar no-print" aria-label="Quick menu">
        <Link href="/" className={`tab ${path === "/" ? "on" : ""}`}><Icon name="home" size={20} />Home</Link>
        {tabItems.map((m) => (
          <Link key={m.href} href={m.href} className={`tab ${isActive(m.href, path, tab) ? "on" : ""}`}>
            <Icon name={m.icon} size={20} />{m.label.split(" ")[0]}
          </Link>
        ))}
        <button type="button" className="tab" onClick={() => setOpen(true)}><Icon name="menu" size={20} />Menu</button>
      </nav>
    </>
  );
}
