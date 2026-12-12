"use server";
import { redirect } from "next/navigation";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { toBags } from "@/lib/money";
import { requestId } from "@/lib/request";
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

  // header and lines in one database call, once per request key: a double tap or a failing line leaves nothing behind
  const sb = await supabaseServer();
  const { data: id, error } = await sb.rpc("create_opening_receipt", {
    p_branch: me.branch.id, p_lines: lines, p_request: requestId(f),
  });
  if (error) back("/stock/opening", "err", dbError(t, error.message));
  redirect(`/receipts/${id}?ok=${encodeURIComponent("Check the numbers, type your staff number and press Post. Then the bags are in stock.")}`);
}
