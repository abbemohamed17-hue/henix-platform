// The owner's morning report: yesterday per branch, built from morning_report() (migration 0067).
// Pure functions only (no database, no server-only), so the page, the cron job and the tests share them.
import { sameSecret } from "./inbound-email";
import { formatMinor } from "./money";

/** Orders not dispatched after this many days are "late". */
export const LATE_DAYS = 2;

/** What morning_report() / morning_report_service() return for one branch. Null sections: no access. */
export type MorningData = {
  branch: { id: string; code: string; name: string; currency: string };
  day: string;
  sales: { count: number; total_minor: number; bags: number; top: { name: string; bags: number; total_minor: number }[] };
  money_in_minor: number;
  expenses_minor: number;
  owing: { total_minor: number; overdue_minor: number; customers: { name: string; phone: string | null; balance_minor: number; overdue_minor: number }[] } | null;
  low_stock: { name: string; bags: number; reorder_level_bags: number }[] | null;
  orders: { open: number; late_days: number; late_count: number; late: { number: string; status: string; customer: string | null; days: number }[] } | null;
  inbox: { new_that_day: number; unread: number } | null;
};

export type BranchMorning = MorningData & {
  quiet: boolean; // nothing sold, received or spent
  net_minor: number; // money in minus expenses
  alerts: string[]; // short lines that need the owner today
};
export type Morning = { day: string; dayLabel: string; branches: BranchMorning[] };

const n = (v: unknown) => Number(v ?? 0) || 0;

/** The day before a YYYY-MM-DD date (calendar arithmetic in UTC, no time zone drift). */
export function dayBefore(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** "Friday, 11 December 2026" for a YYYY-MM-DD date. */
export function dayLabel(ymd: string): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return ymd;
  return new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(d);
}

/** Cleans the raw JSON (numbers may arrive as strings from bigint) and adds totals and alerts. */
export function buildMorning(day: string, raw: MorningData[]): Morning {
  const branches = raw.map((r): BranchMorning => {
    const sales = {
      count: n(r.sales?.count), total_minor: n(r.sales?.total_minor), bags: n(r.sales?.bags),
      top: (r.sales?.top ?? []).slice(0, 5).map((t) => ({ name: String(t.name), bags: n(t.bags), total_minor: n(t.total_minor) })),
    };
    const owing = r.owing && {
      total_minor: n(r.owing.total_minor), overdue_minor: n(r.owing.overdue_minor),
      customers: (r.owing.customers ?? []).slice(0, 5).map((c) => ({ name: String(c.name), phone: c.phone ?? null, balance_minor: n(c.balance_minor), overdue_minor: n(c.overdue_minor) })),
    };
    const low = r.low_stock && r.low_stock.map((s) => ({ name: String(s.name), bags: n(s.bags), reorder_level_bags: n(s.reorder_level_bags) }));
    const orders = r.orders && {
      open: n(r.orders.open), late_days: n(r.orders.late_days) || LATE_DAYS, late_count: n(r.orders.late_count),
      late: (r.orders.late ?? []).map((o) => ({ number: String(o.number), status: String(o.status), customer: o.customer ?? null, days: n(o.days) })),
    };
    const inbox = r.inbox && { new_that_day: n(r.inbox.new_that_day), unread: n(r.inbox.unread) };
    const money_in_minor = n(r.money_in_minor), expenses_minor = n(r.expenses_minor);
    const cur = r.branch.currency;
    const alerts: string[] = [];
    if (orders?.late_count) alerts.push(`${orders.late_count} order${orders.late_count > 1 ? "s" : ""} not dispatched after ${orders.late_days} days or more`);
    if (owing?.overdue_minor) alerts.push(`${formatMinor(owing.overdue_minor, cur)} overdue`);
    if (low?.length) alerts.push(`${low.length} product${low.length > 1 ? "s" : ""} low in stock`);
    if (inbox?.unread) alerts.push(`${inbox.unread} unread in the inbox`);
    return {
      branch: r.branch, day: r.day ?? day, sales, money_in_minor, expenses_minor, owing, low_stock: low, orders, inbox,
      quiet: sales.count === 0 && money_in_minor === 0 && expenses_minor === 0,
      net_minor: money_in_minor - expenses_minor, alerts,
    };
  });
  return { day, dayLabel: dayLabel(day), branches };
}

/** Plain text for WhatsApp and the email body. *bold* is WhatsApp's bold. */
export function morningText(m: Morning, link?: string): string {
  const out: string[] = [`*Henix morning report*`, m.dayLabel];
  for (const b of m.branches) {
    const cur = b.branch.currency, f = (v: number) => formatMinor(v, cur);
    out.push("", `*${b.branch.name}* (${cur})`);
    out.push(b.sales.count
      ? `Sales: ${b.sales.count} invoice${b.sales.count > 1 ? "s" : ""}, ${b.sales.bags} bags, ${f(b.sales.total_minor)}`
      : "Sales: none");
    if (b.sales.top.length) out.push(`Top: ${b.sales.top.map((t) => `${t.name} ${t.bags} bags ${f(t.total_minor)}`).join("; ")}`);
    out.push(`Money in: ${f(b.money_in_minor)} · Expenses: ${f(b.expenses_minor)}`);
    if (b.owing) {
      out.push(`Owed: ${f(b.owing.total_minor)}${b.owing.overdue_minor ? ` (${f(b.owing.overdue_minor)} overdue)` : ""}`);
      b.owing.customers.forEach((c, i) => out.push(`  ${i + 1}. ${c.name} ${f(c.balance_minor)}${c.overdue_minor ? `, overdue ${f(c.overdue_minor)}` : ""}`));
    }
    if (b.low_stock) out.push(b.low_stock.length ? `Low stock: ${b.low_stock.map((s) => `${s.name} (${s.bags} of ${s.reorder_level_bags})`).join(", ")}` : "Low stock: none");
    if (b.orders) {
      out.push(`Orders not dispatched: ${b.orders.open}${b.orders.late_count ? `, ${b.orders.late_count} late (${b.orders.late_days}+ days)` : ""}`);
      for (const o of b.orders.late.slice(0, 5)) out.push(`  ${o.number}${o.customer ? ` ${o.customer}` : ""}, ${o.days} days`);
    }
    if (b.inbox) out.push(`Inbox: ${b.inbox.new_that_day} new that day, ${b.inbox.unread} unread now`);
  }
  if (link) out.push("", link);
  return out.join("\n");
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Simple HTML for the email. Every name is escaped (customer and product names are typed by people). */
export function morningHtml(m: Morning, link?: string): string {
  const rows = m.branches.map((b) => {
    const cur = b.branch.currency, f = (v: number) => esc(formatMinor(v, cur));
    const li = (s: string) => `<li>${s}</li>`;
    const parts: string[] = [];
    parts.push(li(b.sales.count ? `Sales: <b>${b.sales.count}</b> invoices, ${b.sales.bags} bags, <b>${f(b.sales.total_minor)}</b>` : "Sales: none"));
    if (b.sales.top.length) parts.push(li(`Top: ${b.sales.top.map((t) => `${esc(t.name)} ${t.bags} bags ${f(t.total_minor)}`).join("; ")}`));
    parts.push(li(`Money in: <b>${f(b.money_in_minor)}</b> · Expenses: ${f(b.expenses_minor)}`));
    if (b.owing) parts.push(li(`Owed: ${f(b.owing.total_minor)}${b.owing.overdue_minor ? ` (${f(b.owing.overdue_minor)} overdue)` : ""}` +
      (b.owing.customers.length ? `<ol>${b.owing.customers.map((c) => li(`${esc(c.name)} ${f(c.balance_minor)}${c.overdue_minor ? `, overdue ${f(c.overdue_minor)}` : ""}`)).join("")}</ol>` : "")));
    if (b.low_stock) parts.push(li(b.low_stock.length ? `Low stock: ${b.low_stock.map((s) => `${esc(s.name)} (${s.bags} of ${s.reorder_level_bags})`).join(", ")}` : "Low stock: none"));
    if (b.orders) parts.push(li(`Orders not dispatched: ${b.orders.open}${b.orders.late_count ? `, <b>${b.orders.late_count} late</b> (${b.orders.late_days}+ days)` : ""}`));
    if (b.inbox) parts.push(li(`Inbox: ${b.inbox.new_that_day} new that day, ${b.inbox.unread} unread now`));
    return `<h2 style="color:#1F5132;margin:18px 0 6px">${esc(b.branch.name)} (${esc(cur)})</h2><ul>${parts.join("")}</ul>`;
  }).join("");
  const open = link ? `<p><a href="${esc(link)}">Open the report in Henix</a></p>` : "";
  return `<div style="font-family:Inter,Arial,sans-serif;color:#1B1F1A"><h1 style="font-size:20px">Henix morning report</h1><p>${esc(m.dayLabel)}</p>${rows}${open}</div>`;
}

/** WhatsApp share link without a fixed number: the owner picks the chat. */
export const shareLink = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;

/** Vercel Cron sends "Authorization: Bearer <CRON_SECRET>". No secret set = nobody gets in. */
export function cronAllowed(authorization: string | null | undefined, secret: string | null | undefined): boolean {
  if (!secret) return false;
  return sameSecret(authorization ?? "", `Bearer ${secret}`);
}

export type EmailConfig = { key: string; to: string[]; from: string };
/** Email is on only when RESEND_API_KEY and MORNING_REPORT_TO are set (and never on the demo site,
 *  DEMO_MODE=1). MORNING_REPORT_FROM is optional. */
export function emailConfig(env: Record<string, string | undefined>): EmailConfig | null {
  if (env.DEMO_MODE === "1") return null; // the demo site never sends email
  const key = (env.RESEND_API_KEY ?? "").trim();
  const to = (env.MORNING_REPORT_TO ?? "").split(",").map((s) => s.trim()).filter((s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s));
  if (!key || !to.length) return null;
  return { key, to, from: (env.MORNING_REPORT_FROM ?? "").trim() || "Henix <onboarding@resend.dev>" };
}
