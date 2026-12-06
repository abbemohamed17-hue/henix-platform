"use server";
import { redirect } from "next/navigation";
import { back } from "@/lib/flash";
import { loginEmail, phoneToEmail } from "@/lib/phone";
import { DEMO_ACCOUNTS, demoEnabled } from "@/lib/demo";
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

/** One-tap demo login. Works only when DEMO_PASSWORD is set and only for the fixed demo phones. */
export async function demoLogin(formData: FormData) {
  const t = await getT();
  const acc = DEMO_ACCOUNTS.find((a) => a.key === formData.get("who"));
  if (!demoEnabled() || !acc) back("/login", "err", t("login.failed"));
  const sb = await supabaseServer();
  const { error } = await sb.auth.signInWithPassword({ email: phoneToEmail(acc!.phone), password: process.env.DEMO_PASSWORD! });
  if (error) back("/login", "err", t("login.failed"));
  redirect("/");
}
