"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";

export async function setLocale(formData: FormData) {
  const locale = formData.get("locale") === "en" ? "en" : "so";
  (await cookies()).set("locale", locale, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  const sb = await supabaseServer();
  const { data } = await sb.auth.getUser();
  if (data.user) await sb.rpc("set_my_locale", { p_locale: locale });
  revalidatePath("/", "layout");
}

export async function setBranch(formData: FormData) {
  (await cookies()).set("branch", String(formData.get("branch") ?? ""), { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  revalidatePath("/", "layout");
}

export async function logout() {
  const sb = await supabaseServer();
  await sb.auth.signOut();
  redirect("/login");
}
