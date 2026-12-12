"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { toBags, toMinor } from "@/lib/money";
import { requireStaffNo } from "@/lib/handler";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim() || null;

export async function newReceipt(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "storekeeper"] });
  const sb = await supabaseServer();
  const { data, error } = await sb.from("receipts").insert({
    branch_id: me.branch.id, truck_plate: s(f, "truck_plate"), driver_name: s(f, "driver_name"),
    waybill_ref: s(f, "waybill_ref"), received_on: s(f, "received_on") ?? undefined,
    from_location: s(f, "from_location") ?? "Nairobi", note: s(f, "note"), source: "manual",
  }).select("id").single();
  if (error) back("/receipts/new", "err", dbError(t, error.message));
  redirect(`/receipts/${data.id}`);
}

export async function addLine(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "storekeeper"] });
  const id = String(f.get("receipt_id"));
  const bags = toBags(f.get("bags"));
  const cost = toMinor(String(f.get("cost") ?? "0") || "0");
  if (bags === null || cost === null) back(`/receipts/${id}`, "err", t("import.bad_bags"));
  const sb = await supabaseServer();
  const { error } = await sb.from("receipt_lines").insert({
    receipt_id: id, branch_id: me.branch.id, product_id: String(f.get("product_id")),
    bags_expected: bags, bags_received: bags, cost_per_bag_minor: cost, currency: me.branch.currency,
    batch_no: s(f, "batch_no"),
  });
  if (error) back(`/receipts/${id}`, "err", dbError(t, error.message));
  revalidatePath(`/receipts/${id}`);
  redirect(`/receipts/${id}`);
}

export async function saveLines(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "storekeeper"] });
  const id = String(f.get("receipt_id"));
  const sb = await supabaseServer();
  for (const lineId of f.getAll("line_id").map(String)) {
    const counted = toBags(f.get(`counted_${lineId}`));
    const cost = toMinor(String(f.get(`cost_${lineId}`) ?? ""));
    if (counted === null || cost === null) back(`/receipts/${id}`, "err", t("import.bad_bags"));
    const { error } = await sb.from("receipt_lines").update({
      bags_received: counted, cost_per_bag_minor: cost, batch_no: s(f, `batch_${lineId}`),
    }).eq("id", lineId);
    if (error) back(`/receipts/${id}`, "err", dbError(t, error.message));
  }
  if (f.get("then") === "post") {
    const staffNo = await requireStaffNo(me.branch.id, s(f, "staff_no"), `/receipts/${id}`);
    const { error } = await sb.rpc("post_receipt", { p_receipt: id });
    if (error) back(`/receipts/${id}`, "err", dbError(t, error.message));
    await sb.rpc("set_handler", { p_ref_table: "receipts", p_ref_id: id, p_staff_no: staffNo });
    const diff = await reportDifferences(id, me.branch.id, staffNo);
    revalidatePath("/stock");
    back(`/receipts/${id}`, diff ? "err" : "ok", diff
      ? `${t("receipt.posted")} The count did not match what was sent: a fault report and a logbook note were made (${diff}).`
      : t("receipt.posted"));
  }
  back(`/receipts/${id}`, "ok", t("common.saved"));
}

export async function removeLine(f: FormData) {
  await ctx({ roles: ["owner", "storekeeper"] });
  const sb = await supabaseServer();
  await sb.from("receipt_lines").delete().eq("id", String(f.get("line_id")));
  redirect(`/receipts/${f.get("receipt_id")}`);
}

/** After posting: if counted bags differ from what was sent, open a fault report and write the logbook. */
async function reportDifferences(id: string, branch: string, staffNo: string): Promise<string | null> {
  const sb = await supabaseServer();
  const [{ data: r }, { data: lines }] = await Promise.all([
    sb.from("receipts").select("number, truck_plate, from_location").eq("id", id).maybeSingle(),
    sb.from("receipt_lines").select("bags_expected, bags_received, products(name)").eq("receipt_id", id),
  ]);
  const off = (lines ?? []).filter((l) => l.bags_expected !== null && l.bags_received !== null && l.bags_received !== l.bags_expected);
  if (!off.length) return null;
  const text = off.map((l) => {
    const d = (l.bags_received ?? 0) - (l.bags_expected ?? 0);
    return `${(l.products as unknown as { name: string } | null)?.name}: sent ${l.bags_expected}, counted ${l.bags_received} (${d > 0 ? "+" : ""}${d})`;
  }).join("; ");
  const what = `Receipt ${r?.number ?? ""} truck ${r?.truck_plate ?? ""}`.trim();
  await sb.rpc("report_issue", {
    p_branch: branch, p_category: "delivery", p_machine: null, p_asset: what,
    p_description: `Count does not match what was sent from ${r?.from_location ?? "the sender"}. ${text}`,
    p_cause: `Counted by ${staffNo}`, p_severity: "medium", p_stops: false,
  });
  await sb.rpc("add_log", { p_branch: branch, p_category: "stock", p_body: `${what}: difference on arrival. ${text}. Counted by ${staffNo}.`, p_shift: null });
  return `${off.length} line${off.length > 1 ? "s" : ""}`;
}

/** Undo a posted stock entry typed by mistake: minus rows in the ledger, entry marked cancelled. */
export async function cancelReceipt(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "storekeeper"] });
  const id = String(f.get("receipt_id"));
  const sb = await supabaseServer();
  const { error } = await sb.rpc("cancel_receipt", { p_receipt: id, p_reason: String(f.get("reason") ?? "") });
  if (error) back(`/receipts/${id}`, "err", dbError(t, error.message));
  revalidatePath("/stock");
  revalidatePath(`/receipts/${id}`);
  back(`/receipts/${id}`, "ok", "Stock entry undone. The bags are taken out of stock; the entry stays in the history.");
}

/** Undo a posted entry and open a draft with the same lines, to fix and post again. */
export async function correctReceipt(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "storekeeper"] });
  const id = String(f.get("receipt_id"));
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("correct_receipt", { p_receipt: id, p_reason: String(f.get("reason") ?? "") });
  if (error || !data) back(`/receipts/${id}`, "err", dbError(t, error?.message ?? ""));
  revalidatePath("/stock");
  revalidatePath("/receipts");
  back(`/receipts/${data}`, "ok", "The old entry is undone. Fix the numbers in this new draft, then post it.");
}

/** A draft never touched stock, so it can be thrown away. */
export async function deleteDraft(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "storekeeper"] });
  const id = String(f.get("receipt_id"));
  const sb = await supabaseServer();
  await sb.from("receipt_lines").delete().eq("receipt_id", id);
  const { error } = await sb.from("receipts").delete().eq("id", id).eq("status", "draft");
  if (error) back(`/receipts/${id}`, "err", dbError(t, error.message));
  revalidatePath("/receipts");
  back("/receipts", "ok", "Draft thrown away.");
}
