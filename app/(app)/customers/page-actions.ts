"use server";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

// Make (or renew) the customer's own page link. Renewing stops the old link at once.
export async function makeCustomerPage(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const id = String(f.get("customer_id"));
  const sb = await supabaseServer();
  const { error } = await sb.rpc("make_customer_page", { p_customer: id, p_renew: f.get("renew") === "1" });
  if (error) back(`/customers/${id}`, "err", dbError(t, error.message));
  revalidatePath(`/customers/${id}`);
  back(`/customers/${id}#page`, "ok", f.get("renew") === "1" ? "New link made. The old link no longer works." : "Customer page ready. Send it on WhatsApp.");
}

// Staff saw a WhatsApp message from the customer's number: the number is theirs.
export async function confirmWhatsapp(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const id = String(f.get("customer_id"));
  const sb = await supabaseServer();
  const { error } = await sb.rpc("confirm_customer_whatsapp", { p_customer: id, p_ok: f.get("ok") === "1" });
  if (error) back(`/customers/${id}`, "err", dbError(t, error.message));
  revalidatePath(`/customers/${id}`);
  back(`/customers/${id}#page`, "ok", f.get("ok") === "1" ? "WhatsApp confirmed. Send the page link to this number." : t("common.saved"));
}

// The customer asked for their page and staff sent it: clear the request, keep the link.
export async function closePageRequest(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const id = String(f.get("customer_id"));
  const sb = await supabaseServer();
  const { error } = await sb.rpc("close_page_request", { p_customer: id });
  if (error) back(`/customers/${id}`, "err", dbError(t, error.message));
  revalidatePath(`/customers/${id}`);
  revalidatePath("/customers");
  back(`/customers/${id}#page`, "ok", t("common.saved"));
}

// Reseller (agrovet): their own page also shows balance, credit limit, open invoices and payments.
export async function setReseller(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const id = String(f.get("customer_id"));
  const on = f.get("on") === "1";
  const sb = await supabaseServer();
  const { error } = await sb.from("customers").update({ is_reseller: on }).eq("id", id);
  if (error) back(`/customers/${id}`, "err", dbError(t, error.message));
  revalidatePath(`/customers/${id}`);
  back(`/customers/${id}#page`, "ok", on ? "Marked as reseller. Their page now shows their account." : "No longer a reseller. Their page hides the account.");
}
