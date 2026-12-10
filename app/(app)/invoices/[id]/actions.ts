"use server";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { toMinor } from "@/lib/money";
import { ctx } from "@/lib/session";
import { dbError } from "@/lib/i18n";
import { supabaseServer } from "@/lib/supabase/server";

export async function correctInvoice(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const id = String(f.get("invoice_id"));
  const path = `/invoices/${id}`;
  const total = toMinor(String(f.get("new_total") ?? ""));
  if (total === null) back(path, "err", "Write the new total, for example 95.00");
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("correct_invoice", { p_invoice: id, p_new_total_minor: total, p_reason: String(f.get("reason") ?? "") });
  if (error) back(path, "err", dbError(t, error.message));
  revalidatePath(path);
  back(path, "ok", `Correction ${data} saved. The invoice now shows the new total.`);
}

export async function voidInvoice(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const id = String(f.get("invoice_id"));
  const path = `/invoices/${id}`;
  if (f.get("confirm") !== "yes") back(path, "err", "Tick the box to confirm that you want to cancel this invoice.");
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("void_invoice", { p_invoice: id, p_reason: String(f.get("reason") ?? ""), p_return_stock: f.get("return_stock") === "yes" });
  if (error) back(path, "err", dbError(t, error.message));
  revalidatePath(path);
  back(path, "ok", `Invoice cancelled (${data}).`);
}

export async function setInvoiceTerms(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const id = String(f.get("invoice_id"));
  const path = `/invoices/${id}`;
  const days = Number(f.get("terms_days"));
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("set_invoice_terms", { p_invoice: id, p_days: days });
  if (error) back(path, "err", dbError(t, error.message));
  revalidatePath(path);
  revalidatePath("/money");
  back(path, "ok", days === 0 ? "Payment terms: on the spot." : `Payment terms: ${days} days. Due ${data}.`);
}
