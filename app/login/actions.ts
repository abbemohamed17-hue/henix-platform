"use server";
import { redirect } from "next/navigation";
import { back } from "@/lib/flash";
import { loginEmail } from "@/lib/phone";
import { getT } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

export async function login(formData: FormData) {
  const t = await getT();
  const sb = await supabaseServer();
  const { data, error } = await sb.auth.signInWithPassword({
    email: loginEmail(String(formData.get("id") ?? "")),
    password: String(formData.get("password") ?? ""),
  });
  if (error || !data.user) back("/login", "err", t("login.failed"));
  const { data: p } = await sb.from("profiles").select("is_active").eq("id", data.user.id).maybeSingle();
  if (!p?.is_active) {
    await sb.auth.signOut();
    back("/login", "err", t("login.inactive"));
  }
  redirect("/");
}
