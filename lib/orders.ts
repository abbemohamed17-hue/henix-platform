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

export function invoiceText(t: T, branch: string, inv: { id: string; number: string; total_minor: number; currency: string }, orderNumber: string) {
  return t("invoice.message", {
    branch, number: inv.number, order: orderNumber, total: formatMinor(inv.total_minor, inv.currency), url: signDoc("invoice", inv.id),
  });
}
