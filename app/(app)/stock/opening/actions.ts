"use server";
import { redirect } from "next/navigation";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { toBags } from "@/lib/money";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

/**
 * "What is in the store now": one number per product becomes ONE draft receipt.
 * Nothing goes into stock until a person opens the receipt and presses Post (rule 5),
 * and posting writes the normal stock_moves rows and lot numbers (rules 1 and 4).
 */
export async function createStockReceipt(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "storekeeper"] });
  const lines: { product_id: string; bags: number }[] = [];
  for (const [key, value] of f.entries()) {
    if (!key.startsWith("bags_") || String(value).trim() === "") continue;
    const bags = toBags(value);
    if (bags === null) back("/stock/opening", "err", t("import.bad_bags"));
    if (bags > 0) lines.push({ product_id: key.slice(5), bags });
  }
  if (!lines.length) back("/stock/opening", "err", "Type the number of bags for at least one product.");

  const sb = await supabaseServer();
  const { data: rec, error } = await sb.from("receipts").insert({
    branch_id: me.branch.id, truck_plate: "IN STORE", from_location: "Counted in store",
    received_on: new Date().toISOString().slice(0, 10), note: "Stock in the store, typed by hand", source: "manual",
  }).select("id").single();
  if (error) back("/stock/opening", "err", dbError(t, error.message));

  const { error: lineErr } = await sb.from("receipt_lines").insert(lines.map((l) => ({
    receipt_id: rec.id, branch_id: me.branch.id, product_id: l.product_id,
    bags_expected: l.bags, bags_received: l.bags, cost_per_bag_minor: 0, currency: me.branch.currency,
  })));
  if (lineErr) back("/stock/opening", "err", dbError(t, lineErr.message));
  redirect(`/receipts/${rec.id}?ok=${encodeURIComponent("Check the numbers, type your staff number and press Post. Then the bags are in stock.")}`);
}
