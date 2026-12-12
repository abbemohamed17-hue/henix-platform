"use server";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim() || null;

/** Owner edits the headline, text and promises of the web shop for the branch now open. */
export async function saveShopTexts(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner"] });
  const { error } = await (await supabaseServer()).from("branches")
    .update({ shop_title: s(f, "shop_title"), shop_text: s(f, "shop_text"), shop_promises: s(f, "shop_promises") })
    .eq("id", me.branch.id);
  if (error) back("/webshop", "err", dbError(t, error.message));
  revalidatePath("/webshop");
  revalidatePath(`/shop/${me.branch.code.toLowerCase()}`);
  back("/webshop", "ok", "Shop texts saved.");
}
