"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";
import { SOMALI_ENABLED } from "@/lib/i18n";
import { logActivity } from "./activity";

export async function setLocale(formData: FormData) {
  const locale = SOMALI_ENABLED && formData.get("locale") === "so" ? "so" : "en";
  (await cookies()).set("locale", locale, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  const sb = await supabaseServer();
  const { data } = await sb.auth.getUser();
  if (data.user) await sb.rpc("set_my_locale", { p_locale: locale });
  revalidatePath("/", "layout");
}

export async function setBranch(formData: FormData) {
  const branch = String(formData.get("branch") ?? "");
  (await cookies()).set("branch", branch, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  await logActivity("branch_switch", {}, branch);
  revalidatePath("/", "layout");
  redirect("/");
}

export async function logout() {
  const sb = await supabaseServer();
  await sb.auth.signOut();
  redirect("/login");
}
