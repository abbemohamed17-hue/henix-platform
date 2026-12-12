"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { back } from "@/lib/flash";
import { loginCandidates, loginEmail, phoneToEmail } from "@/lib/phone";
import { demoAccounts, demoEnabled } from "@/lib/demo";
import { getT } from "@/lib/session";
import { clientIp } from "@/lib/ip";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { googleEnabled, siteOrigin } from "@/lib/google";
import { logActivity } from "@/app/actions/activity";

export async function login(formData: FormData) {
  const t = await getT();
  const email = loginEmail(String(formData.get("id") ?? "").slice(0, 120));
  // slow down password guessing: per phone/email and per network address
  const admin = supabaseAdmin();
  const ip = await clientIp();
  const [{ data: okId }, { data: okIp }] = await Promise.all([
    admin.rpc("rate_limit_hit", { p_key: `login-id:${email}`, p_max: 8, p_window_seconds: 900 }),
    admin.rpc("rate_limit_hit", { p_key: `login-ip:${ip}`, p_max: 30, p_window_seconds: 900 }),
  ]);
  if (!okId || !okIp) back("/login", "err", "Too many tries. Wait 15 minutes and try again, or ask the owner to reset your password.");
  const sb = await supabaseServer();
  const password = String(formData.get("password") ?? "");
  let res: Awaited<ReturnType<typeof sb.auth.signInWithPassword>> | null = null;
  for (const email of loginCandidates(String(formData.get("id") ?? ""))) {
    res = await sb.auth.signInWithPassword({ email, password });
    if (!res.error && res.data.user) break;
  }
  const { data, error } = res!;
  if (error || !data.user) back("/login", "err", t("login.failed"));
  const { data: p } = await sb.from("profiles").select("is_active").eq("id", data.user.id).maybeSingle();
  if (!p?.is_active) {
    await sb.auth.signOut();
    back("/login", "err", t("login.inactive"));
  }
  await logActivity("login", { how: "password" });
  redirect("/");
}

/** One-tap demo login. Works only when DEMO_PASSWORD is set and only for the fixed demo logins
 *  (on the demo site, DEMO_MODE=1, the logins made by scripts/demo/seed-demo.mjs). */
export async function demoLogin(formData: FormData) {
  const t = await getT();
  const acc = demoAccounts().find((a) => a.key === formData.get("who"));
  if (!demoEnabled() || !acc) back("/login", "err", t("login.failed"));
  const sb = await supabaseServer();
  const email = acc!.login.includes("@") ? acc!.login : phoneToEmail(acc!.login);
  const { error } = await sb.auth.signInWithPassword({ email, password: process.env.DEMO_PASSWORD! });
  if (error) back("/login", "err", t("login.failed"));
  // open the department the button belongs to
  const { data: br } = await sb.from("branches").select("id").eq("code", acc!.dept).maybeSingle();
  if (br) (await cookies()).set("branch", br.id, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  redirect("/");
}

/** "Log in with Google": only works for a Google account already connected to a Henix login (see /auth/callback). */
export async function googleLogin() {
  const t = await getT();
  if (!googleEnabled()) back("/login", "err", t("login.failed"));
  const sb = await supabaseServer();
  const { data, error } = await sb.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${await siteOrigin()}/auth/callback`, queryParams: { prompt: "select_account" } },
  });
  if (error || !data.url) back("/login", "err", t("login.google_failed"));
  redirect(data.url);
}
