import "server-only";
import { appUrl, pname } from "./format";
import type { Locale, T } from "./i18n";
import { formatMinor } from "./money";
import { signDoc } from "./sign";
import { supabaseServer } from "./supabase/server";

export async function statusLinkUrl(orderId: string): Promise<string | null> {
  const sb = await supabaseServer();
  const { data } = await sb.rpc("order_status_link", { p_order: orderId });
  return data ? `${appUrl()}/o/${data}` : null;
}

type Line = { bags: number; unit_price_minor: number; currency: string; products: { name: string; name_so: string | null } | null };

export function linesText(lines: Line[], locale: Locale) {
  return lines.map((l) => `${l.bags} x ${pname(l.products, locale)}`).join("\n");
}

export const total = (lines: Line[]) => lines.reduce((a, l) => a + l.bags * Number(l.unit_price_minor), 0);

export function confirmationText(t: T, locale: Locale, o: { number: string; currency: string }, branch: string, lines: Line[], url: string) {
  return t("orders.confirmation_message", {
    branch, number: o.number, lines: linesText(lines, locale), total: formatMinor(total(lines), o.currency), url,
  });
}

type InvMsg = { id: string; number: string; total_minor: number | string; currency: string;
  paid_minor?: number | string | null; open_minor?: number | string | null; due_on?: string | null; is_void?: boolean | null };

/** WhatsApp text for an invoice: says if it is paid in full, or what is left to pay, by when, and the code to give. */
export function invoiceText(t: T, branch: string, inv: InvMsg, orderNumber: string) {
  const m = (v: number | string | null | undefined) => formatMinor(Number(v ?? 0), inv.currency);
  const base = { branch, number: inv.number, order: orderNumber, total: m(inv.total_minor), url: signDoc("invoice", inv.id) };
  if (inv.open_minor == null || inv.is_void) return t("invoice.message", base);
  if (Number(inv.open_minor) <= 0) return t("invoice.message_paid", base);
  return t("invoice.message_open", { ...base, paid: m(inv.paid_minor), open: m(inv.open_minor), due: dueText(inv.due_on) });
}

/** "today" or "12 Dec 2026" */
export function dueText(due: string | null | undefined) {
  if (!due) return "today";
  const d = new Date(`${due}T00:00:00Z`);
  const today = new Date().toISOString().slice(0, 10);
  if (due <= today) return due === today ? "today" : `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })} (overdue)`;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
