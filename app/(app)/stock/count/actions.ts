"use server";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { toBags } from "@/lib/money";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

export async function postCount(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "storekeeper"] });
  const counted = toBags(f.get("counted"));
  if (counted === null) back("/stock/count", "err", t("import.bad_bags"));
  const [product, lot] = String(f.get("target")).split("|");
  const sb = await supabaseServer();
  const { data, error } = await sb.from("stock_counts").insert({
    branch_id: me.branch.id, product_id: product, lot_id: lot || null, counted_bags: counted,
    note: String(f.get("note") ?? "").trim() || null,
  }).select("id").single();
  if (error) back("/stock/count", "err", dbError(t, error.message));
  const { data: diff, error: e2 } = await sb.rpc("post_stock_count", { p_count: data.id });
  if (e2) back("/stock/count", "err", dbError(t, e2.message));
  revalidatePath("/stock");
  back("/stock/count", "ok", t("stock.count_done", { n: diff > 0 ? `+${diff}` : diff }));
}
