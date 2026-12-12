"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { toBags, toMinor } from "@/lib/money";
import { recordHandler, requireStaffNo } from "@/lib/handler";
import { requestId } from "@/lib/request";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { creditPass, dropPass } from "@/lib/credit-server";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim() || null;
const SELL = ["owner", "sales_clerk"] as const;

export async function createCustomer(f: FormData) {
  const { me, t } = await ctx({ roles: [...SELL] });
  const sb = await supabaseServer();
  const limit = s(f, "credit_limit");
  const { data, error } = await sb.rpc("create_customer", {
    p_branch: me.branch.id, p_name: s(f, "name"), p_phone: s(f, "phone"), p_location: s(f, "location"),
    p_credit_limit_minor: limit ? toMinor(limit) : null, p_note: s(f, "note"),
  });
  if (error) back(String(f.get("back") ?? "/customers"), "err", dbError(t, error.message));
  const area = s(f, "area");
  if (area) await sb.from("customers").update({ area: area.slice(0, 60) }).eq("id", data);
  revalidatePath("/customers");
  redirect(f.get("then") === "order" ? `/orders/new?customer=${data}` : `/customers/${data}`);
}

export async function updateCustomer(f: FormData) {
  const { t } = await ctx({ roles: [...SELL] });
  const id = String(f.get("id"));
  const sb = await supabaseServer();
  const limit = s(f, "credit_limit");
  const { error } = await sb.from("customers").update({
    name: s(f, "name"), phone: s(f, "phone"), location: s(f, "location"), area: s(f, "area")?.slice(0, 60) ?? null,
    credit_limit_minor: limit ? toMinor(limit) : null, note: s(f, "note"),
  }).eq("id", id);
  if (error) back(`/customers/${id}`, "err", dbError(t, error.message));
  back(`/customers/${id}`, "ok", t("common.saved"));
}

export async function createOrder(f: FormData) {
  const { me, t } = await ctx({ roles: [...SELL] });
  const lines = f.getAll("product_id").map(String)
    .map((p) => ({ product_id: p, bags: toBags(f.get(`bags_${p}`)) ?? 0, unit_price_minor: toMinor(String(f.get(`price_${p}`) ?? "")) ?? undefined }))
    .filter((l) => l.bags > 0);
  if (!lines.length) back("/orders/new", "err", t("public.nothing"));
  const sb = await supabaseServer();
  const pass = await creditPass(sb, me, f, s(f, "customer_id"));
  const { data, error } = await sb.rpc("create_order", {
    p_branch: me.branch.id, p_customer: s(f, "customer_id"), p_channel: "whatsapp", p_lines: lines, p_note: s(f, "note"),
    p_request: requestId(f),
  });
  await dropPass(sb, pass);
  if (error) back(`/orders/new?customer=${s(f, "customer_id") ?? ""}`, "err", dbError(t, error.message));
  revalidatePath("/orders");
  redirect(`/orders/${data}`);
}

async function orderRpc(f: FormData, fn: string, okKey: Parameters<Awaited<ReturnType<typeof ctx>>["t"]>[0]) {
  const { t } = await ctx({ roles: [...SELL] });
  const id = String(f.get("order_id"));
  const sb = await supabaseServer();
  const { error } = await sb.rpc(fn, { p_order: id });
  if (error) back(`/orders/${id}`, "err", dbError(t, error.message));
  revalidatePath(`/orders/${id}`);
  back(`/orders/${id}`, "ok", t(okKey));
}

export async function setLinePrice(f: FormData) {
  const { t } = await ctx({ roles: [...SELL] });
  const id = String(f.get("order_id"));
  const price = toMinor(String(f.get("price") ?? ""));
  if (price === null) back(`/orders/${id}`, "err", t("err.generic", { what: t("common.price") }));
  const sb = await supabaseServer();
  const { error } = await sb.rpc("set_line_price", { p_line: String(f.get("line_id")), p_price_minor: price });
  if (error) back(`/orders/${id}`, "err", dbError(t, error.message));
  revalidatePath(`/orders/${id}`);
  back(`/orders/${id}`, "ok", t("common.saved"));
}

export async function confirmOrder(f: FormData) {
  const { me, t } = await ctx({ roles: [...SELL] });
  const id = String(f.get("order_id"));
  const sb = await supabaseServer();
  const pass = await creditPass(sb, me, f, s(f, "customer_id"));
  const { error } = await sb.rpc("confirm_order", { p_order: id });
  await dropPass(sb, pass);
  if (error) back(`/orders/${id}`, "err", dbError(t, error.message));
  revalidatePath(`/orders/${id}`);
  back(`/orders/${id}`, "ok", t("status.confirmed"));
}
export async function cancelOrder(f: FormData) { await orderRpc(f, "cancel_order", "status.cancelled"); }

/** One button for a wrong order: cancels it, or for a sale already sent out cancels the invoice,
 *  refunds any money and puts the bags back in stock. Nothing is deleted from the ledger. */
export async function removeOrder(f: FormData) {
  const { t } = await ctx({ roles: [...SELL] });
  const id = String(f.get("order_id"));
  const path = `/orders/${id}`;
  if (f.get("confirm") !== "yes") back(path, "err", "Tick the box to confirm that you want to remove this order.");
  const sb = await supabaseServer();
  const { error } = await sb.rpc("remove_order", { p_order: id, p_reason: String(f.get("reason") ?? "") });
  if (error) back(path, "err", dbError(t, error.message));
  revalidatePath(path);
  revalidatePath("/orders");
  back(path, "ok", "Order removed. Any money was refunded and the bags are back in stock.");
}
export async function markDelivered(f: FormData) { await orderRpc(f, "mark_delivered", "status.delivered"); }

export async function postDispatch(f: FormData) {
  const { me, t } = await ctx({ roles: [...SELL] });
  const id = String(f.get("order_id"));
  const staffNo = await requireStaffNo(me.branch.id, s(f, "staff_no"), `/orders/${id}/dispatch`);
  const lines = f.getAll("pick").map(String).map((k) => {
    const [order_line_id, lot_id] = k.split("|");
    return { order_line_id, lot_id, bags: toBags(f.get(`take_${k}`)) ?? 0 };
  }).filter((l) => l.bags > 0);
  const sb = await supabaseServer();
  const { data: dispatchId, error } = await sb.rpc("post_dispatch", {
    p_order: id, p_vehicle: s(f, "vehicle"), p_driver: s(f, "driver"), p_driver_phone: s(f, "driver_phone"), p_lines: lines,
  });
  if (error) back(`/orders/${id}/dispatch`, "err", dbError(t, error.message));
  await recordHandler("dispatches", dispatchId, staffNo);
  revalidatePath(`/orders/${id}`);
  revalidatePath("/stock");
  back(`/orders/${id}`, "ok", t("status.loaded"));
}

export async function recordPayment(f: FormData) {
  const { t } = await ctx({ roles: [...SELL] });
  const backTo = String(f.get("back") ?? "/money");
  const amount = toMinor(String(f.get("amount") ?? ""));
  if (!amount) back(backTo, "err", t("err.generic", { what: t("common.amount") }));
  const sb = await supabaseServer();
  const { error } = await sb.rpc("record_payment", {
    p_customer: String(f.get("customer_id")), p_amount_minor: amount, p_method: String(f.get("method")),
    p_invoice: s(f, "invoice_id"), p_reference: s(f, "reference"), p_paid_on: s(f, "paid_on"),
    p_request: requestId(f),
  });
  if (error) back(backTo, "err", dbError(t, error.message));
  revalidatePath(backTo);
  back(backTo, "ok", t("common.saved"));
}

export async function counterSale(f: FormData) {
  const { me, t } = await ctx({ roles: [...SELL] });
  let lines: { product_id: string; bags: number; unit_price_minor?: number }[] = [];
  try { lines = JSON.parse(String(f.get("lines") ?? "[]")); } catch { /* empty basket */ }
  lines = lines.filter((l) => Number.isInteger(l.bags) && l.bags > 0);
  if (!lines.length) back("/counter", "err", t("public.nothing"));
  const method = String(f.get("method"));
  // part payment: empty = pays everything; only for a named customer (the rest goes on their balance)
  const paidText = String(f.get("paid") ?? "").trim();
  const paidNow = paidText && f.get("customer_id") ? toMinor(paidText) : null;
  if (paidText && f.get("customer_id") && paidNow === null) back("/counter", "err", "Write the amount paid now, for example 50.00");
  const sb = await supabaseServer();
  const pass = await creditPass(sb, me, f, s(f, "customer_id"));
  const { data, error } = await sb.rpc("post_counter_sale", {
    p_branch: me.branch.id, p_lines: lines, p_customer: s(f, "customer_id"),
    p_method: method === "credit" ? null : method, p_reference: s(f, "reference"),
    p_request: requestId(f), p_paid_minor: paidNow,
  });
  await dropPass(sb, pass);
  if (error) back("/counter", "err", dbError(t, error.message));
  // money left on the invoice: when must the rest be paid (7, 14 or 30 days)
  const terms = Number(f.get("terms_days") ?? 0);
  if (terms > 0 && data?.invoice_id) await sb.rpc("set_invoice_terms", { p_invoice: data.invoice_id, p_days: terms });
  revalidatePath("/stock");
  redirect(`/counter?done=${data.order_id}`);
}

/** Change one line of an order that is not dispatched yet: bags and price per bag in one save. */
export async function editLine(f: FormData) {
  const { t } = await ctx({ roles: [...SELL] });
  const id = String(f.get("order_id"));
  const line = String(f.get("line_id"));
  const bags = toBags(String(f.get("bags") ?? ""));
  const price = toMinor(String(f.get("price") ?? ""));
  if (bags === null || bags <= 0) back(`/orders/${id}`, "err", "Write the number of bags, 1 or more.");
  if (price === null) back(`/orders/${id}`, "err", t("err.generic", { what: t("common.price") }));
  const sb = await supabaseServer();
  const { error } = await sb.rpc("edit_order_line", { p_line: line, p_bags: bags, p_price_minor: price });
  if (error) back(`/orders/${id}`, "err", dbError(t, error.message));
  revalidatePath(`/orders/${id}`);
  back(`/orders/${id}`, "ok", t("common.saved"));
}

export async function removeLine(f: FormData) {
  const { t } = await ctx({ roles: [...SELL] });
  const id = String(f.get("order_id"));
  const sb = await supabaseServer();
  const { error } = await sb.rpc("remove_order_line", { p_line: String(f.get("line_id")) });
  if (error) back(`/orders/${id}`, "err", dbError(t, error.message));
  revalidatePath(`/orders/${id}`);
  back(`/orders/${id}`, "ok", "Product removed from the order.");
}

export async function addLine(f: FormData) {
  const { t } = await ctx({ roles: [...SELL] });
  const id = String(f.get("order_id"));
  const bags = toBags(String(f.get("bags") ?? ""));
  if (bags === null || bags <= 0) back(`/orders/${id}`, "err", "Write the number of bags, 1 or more.");
  const sb = await supabaseServer();
  const { error } = await sb.rpc("add_order_line", { p_order: id, p_product: String(f.get("product_id") ?? ""), p_bags: bags });
  if (error) back(`/orders/${id}`, "err", dbError(t, error.message));
  revalidatePath(`/orders/${id}`);
  back(`/orders/${id}`, "ok", "Product added to the order.");
}

/** Customer and note of an order that is not sent out yet. Another customer = confirm again (credit check). */
export async function editDetails(f: FormData) {
  const { t } = await ctx({ roles: [...SELL] });
  const id = String(f.get("order_id"));
  const sb = await supabaseServer();
  const { error } = await sb.rpc("edit_order_details", {
    p_order: id, p_customer: String(f.get("customer_id") ?? "") || null, p_note: String(f.get("note") ?? ""),
  });
  if (error) back(`/orders/${id}`, "err", dbError(t, error.message));
  revalidatePath(`/orders/${id}`);
  revalidatePath("/orders");
  back(`/orders/${id}`, "ok", t("common.saved"));
}

/** A sale already sent out: cancel the invoice (money and bags back) and open a corrected copy. */
export async function correctSale(f: FormData) {
  const { t } = await ctx({ roles: [...SELL] });
  const id = String(f.get("order_id"));
  const from = String(f.get("from") ?? "") === "invoice" ? `/invoices/${String(f.get("invoice_id"))}` : `/orders/${id}`;
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("correct_sale", { p_order: id, p_reason: String(f.get("reason") ?? "") });
  if (error || !data) back(from, "err", dbError(t, error?.message ?? ""));
  revalidatePath("/orders");
  revalidatePath("/stock");
  revalidatePath("/money");
  back(`/orders/${data}`, "ok", "The old invoice is cancelled and the bags are back in stock. Change this new order, then confirm and send it out.");
}
