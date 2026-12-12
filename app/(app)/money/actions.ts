"use server";
import { todayLocal } from "@/lib/format";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { toMinor } from "@/lib/money";
import { requestId } from "@/lib/request";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

export async function addExpense(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const amount = toMinor(String(f.get("amount") ?? ""));
  if (!amount) back("/money?tab=expenses", "err", t("err.generic", { what: t("common.amount") }));
  const sb = await supabaseServer();
  const { data: added, error } = await sb.from("expenses").upsert({
    branch_id: me.branch.id, spent_on: String(f.get("spent_on") || todayLocal()),
    category: String(f.get("category") ?? "").trim(), description: String(f.get("description") ?? "").trim() || null,
    amount_minor: amount, currency: me.branch.currency, request_id: requestId(f),
  }, { onConflict: "request_id", ignoreDuplicates: true }).select("id, branch_id");
  if (error) back("/money?tab=expenses", "err", dbError(t, error.message));
  revalidatePath("/money");
  const photo = f.get("photo");
  if (added?.[0] && photo instanceof File && photo.size > 0) {
    const err = await storeExpensePhoto(added[0].id, added[0].branch_id, photo);
    if (err) back("/money?tab=expenses", "err", `Expense saved, but the photo was not: ${err} Add it with "Change".`);
  }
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

const PHOTO_TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", pdf: "application/pdf" };

/** Store the receipt photo of an expense (private bucket, server key) and save its key. Returns an error text or null. */
async function storeExpensePhoto(expenseId: string, branchId: string, file: File): Promise<string | null> {
  if (file.size > 4.5 * 1024 * 1024) return "the photo is larger than 4.5 MB.";
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const starts = (...b: number[]) => b.every((x, i) => head[i] === x);
  const ext = starts(0xff, 0xd8, 0xff) ? "jpg" : starts(0x89, 0x50, 0x4e, 0x47) ? "png" : starts(0x25, 0x50, 0x44, 0x46) ? "pdf" : null;
  if (!ext) return "use a JPG or PNG photo, or a PDF.";
  const key = `${branchId}/${expenseId}.${ext}`;
  const sb = await supabaseServer();
  // the database checks first that this person may change this expense (own expense, not cancelled)
  const { data: old } = await sb.from("expenses").select("receipt_photo_path").eq("id", expenseId).maybeSingle();
  const check = await sb.rpc("set_expense_photo", { p_expense: expenseId, p_path: old?.receipt_photo_path ?? null });
  if (check.error) return dbErrorText(check.error.message);
  const admin = supabaseAdmin();
  const up = await admin.storage.from("expense-photos").upload(key, file, { contentType: PHOTO_TYPES[ext], upsert: true });
  if (up.error) return "it could not be stored. Try again.";
  const { error } = await sb.rpc("set_expense_photo", { p_expense: expenseId, p_path: key });
  if (error) { await admin.storage.from("expense-photos").remove([key]); return dbErrorText(error.message); }
  if (old?.receipt_photo_path && old.receipt_photo_path !== key) await admin.storage.from("expense-photos").remove([old.receipt_photo_path]);
  return null;
}
const dbErrorText = (m: string) => (/only the owner/.test(m) ? "only the owner can change an expense written by someone else." : /cancelled/.test(m) ? "this expense is cancelled." : "not allowed.");

/** Add or replace the receipt photo of an expense. */
export async function setExpensePhoto(f: FormData) {
  await ctx({ roles: ["owner", "sales_clerk"] });
  const path = "/money?tab=expenses";
  const id = String(f.get("expense_id"));
  const photo = f.get("photo");
  if (!(photo instanceof File) || photo.size === 0) back(path, "err", "Choose a photo first.");
  const sb = await supabaseServer();
  const { data: e } = await sb.from("expenses").select("id, branch_id").eq("id", id).maybeSingle();
  if (!e) back(path, "err", "Expense not found.");
  const err = await storeExpensePhoto(e!.id, e!.branch_id, photo as File);
  if (err) back(path, "err", `The photo was not saved: ${err}`);
  revalidatePath("/money");
  back(path, "ok", "Photo saved.");
}

/** Owner: add money that will go out on a date (rent, a truck, salaries) to the cash forecast. */
export async function addPlannedExpense(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner"] });
  const path = "/money?tab=forecast";
  const amount = toMinor(String(f.get("amount") ?? ""));
  if (!amount) back(path, "err", t("err.generic", { what: t("common.amount") }));
  const sb = await supabaseServer();
  const { error } = await sb.rpc("add_planned_expense", {
    p_branch: me.branch.id, p_due_on: String(f.get("due_on") || "") || null,
    p_amount_minor: amount, p_note: String(f.get("note") ?? ""),
  });
  if (error) back(path, "err", dbError(t, error.message));
  revalidatePath("/money");
  back(path, "ok", t("common.saved"));
}

/** Owner: take a planned expense off the plan (paid, or no longer needed). It stays in the history. */
export async function cancelPlannedExpense(f: FormData) {
  const { t } = await ctx({ roles: ["owner"] });
  const path = "/money?tab=forecast";
  const sb = await supabaseServer();
  const { error } = await sb.rpc("cancel_planned_expense", { p_id: String(f.get("id")) });
  if (error) back(path, "err", dbError(t, error.message));
  revalidatePath("/money");
  back(path, "ok", "Taken off the plan.");
}

/** Owner: match an M-Pesa Paybill payment by hand to a customer, optionally to one invoice (by its number). */
export async function matchMpesa(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner"] });
  const path = "/money?tab=mpesa";
  const sb = await supabaseServer();
  const customer = String(f.get("customer_id") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(customer)) back(path, "err", "Choose the customer who paid.");
  const invNo = String(f.get("invoice_no") ?? "").trim().toUpperCase();
  let invoice: string | null = null;
  if (invNo) {
    const { data } = await sb.from("invoices").select("id").eq("branch_id", me.branch.id).eq("customer_id", customer).eq("number", invNo).maybeSingle();
    if (!data) back(path, "err", `Invoice ${invNo} of this customer was not found.`);
    invoice = data!.id;
  }
  const { data, error } = await sb.rpc("mpesa_match", { p_tx: String(f.get("tx_id")), p_customer: customer, p_invoice: invoice });
  if (error) back(path, "err", dbError(t, error.message));
  revalidatePath("/money");
  back(path, "ok", `Payment recorded (${String(data).slice(0, 8)}…).`);
}

/** Owner: put an M-Pesa payment aside with a reason, or bring it back to the list. */
export async function ignoreMpesa(f: FormData) {
  const { t } = await ctx({ roles: ["owner"] });
  const path = "/money?tab=mpesa";
  const sb = await supabaseServer();
  const ignore = f.get("ignore") !== "0";
  const { error } = await sb.rpc("mpesa_ignore", { p_tx: String(f.get("tx_id")), p_note: String(f.get("note") ?? ""), p_ignore: ignore });
  if (error) back(path, "err", dbError(t, error.message));
  revalidatePath("/money");
  back(path, "ok", ignore ? "Put aside." : "Back on the list to match.");
}
