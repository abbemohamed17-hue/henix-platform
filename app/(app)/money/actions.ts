"use server";
import { todayLocal } from "@/lib/format";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { toMinor } from "@/lib/money";
import { requestId } from "@/lib/request";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

export async function addExpense(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const amount = toMinor(String(f.get("amount") ?? ""));
  if (!amount) back("/money?tab=expenses", "err", t("err.generic", { what: t("common.amount") }));
  const sb = await supabaseServer();
  const { error } = await sb.from("expenses").upsert({
    branch_id: me.branch.id, spent_on: String(f.get("spent_on") || todayLocal()),
    category: String(f.get("category") ?? "").trim(), description: String(f.get("description") ?? "").trim() || null,
    amount_minor: amount, currency: me.branch.currency, request_id: requestId(f),
  }, { onConflict: "request_id", ignoreDuplicates: true });
  if (error) back("/money?tab=expenses", "err", dbError(t, error.message));
  revalidatePath("/money");
  back("/money?tab=expenses", "ok", t("common.saved"));
}

/** Change an expense that was typed wrong. The change is kept in the history (audit log). */
export async function editExpense(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const path = "/money?tab=expenses";
  const amount = toMinor(String(f.get("amount") ?? ""));
  if (!amount) back(path, "err", t("err.generic", { what: t("common.amount") }));
  const sb = await supabaseServer();
  const { error } = await sb.rpc("edit_expense", {
    p_expense: String(f.get("expense_id")), p_spent_on: String(f.get("spent_on") || "") || null,
    p_category: String(f.get("category") ?? ""), p_description: String(f.get("description") ?? ""), p_amount_minor: amount,
  });
  if (error) back(path, "err", dbError(t, error.message));
  revalidatePath("/money");
  back(path, "ok", t("common.saved"));
}

/** Cancel an expense: it stays in the list marked CANCELLED and leaves the reports. */
export async function cancelExpense(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const path = "/money?tab=expenses";
  const sb = await supabaseServer();
  const { error } = await sb.rpc("cancel_expense", { p_expense: String(f.get("expense_id")), p_reason: String(f.get("reason") ?? "") });
  if (error) back(path, "err", dbError(t, error.message));
  revalidatePath("/money");
  back(path, "ok", "Expense cancelled. It stays in the list, marked cancelled.");
}

/** Undo a payment typed by mistake: a minus row pointing at it, so the balance comes back. */
export async function undoPayment(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const path = String(f.get("back") || "/money?tab=payments");
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("undo_payment", { p_payment: String(f.get("payment_id")), p_reason: String(f.get("reason") ?? "") });
  if (error) back(path, "err", dbError(t, error.message));
  revalidatePath("/money");
  revalidatePath(path);
  back(path, "ok", `Payment undone (${data}). The amount is open again on the customer's balance.`);
}
