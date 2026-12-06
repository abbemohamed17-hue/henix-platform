"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { toBags, toMinor } from "@/lib/money";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim() || null;

export async function newReceipt(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "storekeeper"] });
  const sb = await supabaseServer();
  const { data, error } = await sb.from("receipts").insert({
    branch_id: me.branch.id, truck_plate: s(f, "truck_plate"), driver_name: s(f, "driver_name"),
    waybill_ref: s(f, "waybill_ref"), received_on: s(f, "received_on") ?? undefined,
    from_location: s(f, "from_location") ?? "Ngong", note: s(f, "note"), source: "manual",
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
  const { t } = await ctx({ roles: ["owner", "storekeeper"] });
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
    const { error } = await sb.rpc("post_receipt", { p_receipt: id });
    if (error) back(`/receipts/${id}`, "err", dbError(t, error.message));
    revalidatePath("/stock");
    back(`/receipts/${id}`, "ok", t("receipt.posted"));
  }
  back(`/receipts/${id}`, "ok", t("common.saved"));
}

export async function removeLine(f: FormData) {
  await ctx({ roles: ["owner", "storekeeper"] });
  const sb = await supabaseServer();
  await sb.from("receipt_lines").delete().eq("id", String(f.get("line_id")));
  redirect(`/receipts/${f.get("receipt_id")}`);
}
