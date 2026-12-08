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
