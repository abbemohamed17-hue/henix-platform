"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

export async function shareLink(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const customer = String(f.get("customer_id") ?? "") || null;
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("create_order_link", { p_branch: me.branch.id, p_customer: customer, p_days: 7 });
  if (error) back("/links", "err", dbError(t, error.message));
  revalidatePath("/links");
  redirect(`/links?new=${data}`);
}

export async function revokeLink(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const sb = await supabaseServer();
  const { error } = await sb.rpc("revoke_order_link", { p_link: String(f.get("id")) });
  if (error) back("/links", "err", dbError(t, error.message));
  revalidatePath("/links");
  back("/links", "ok", t("common.saved"));
}
