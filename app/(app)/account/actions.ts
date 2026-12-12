"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { isLocale, translator } from "@/lib/i18n";
import { back } from "@/lib/flash";
import { googleEnabled, siteOrigin } from "@/lib/google";
import { requireMe } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

/** Connect a Google account to the login that is signed in now. Never creates a login. */
export async function connectGoogle() {
  await requireMe();
  if (!googleEnabled()) back("/account", "err", "Google login is not switched on yet.");
  const sb = await supabaseServer();
  const { data, error } = await sb.auth.linkIdentity({
    provider: "google",
    options: { redirectTo: `${await siteOrigin()}/auth/callback?mode=link`, queryParams: { prompt: "select_account" } },
  });
  if (error || !data?.url) back("/account", "err", "Could not start Google. Try again in a minute.");
  redirect(data.url);
}

/** Remove Google from this login. The phone number and password keep working. */
export async function disconnectGoogle() {
  await requireMe();
  const sb = await supabaseServer();
  const { data } = await sb.auth.getUserIdentities();
  const identities = data?.identities ?? [];
  const google = identities.find((i) => i.provider === "google");
  if (!google) back("/account", "ok", "Google was not connected.");
  if (identities.length < 2) back("/account", "err", "Google is the only way into this login, so it cannot be removed.");
  const { error } = await sb.auth.unlinkIdentity(google);
  if (error) back("/account", "err", "Could not remove Google. Try again.");
  back("/account", "ok", "Google is no longer connected.");
}

/** Change your own password. Needs the current one, so a borrowed phone cannot lock you out. */
export async function changePassword(formData: FormData) {
  await requireMe();
  const current = String(formData.get("current") ?? "");
  const next = String(formData.get("password") ?? "");
  if (next.length < 8) back("/account", "err", "The new password must be at least 8 characters.");
  if (next !== formData.get("password2")) back("/account", "err", "The two new passwords are not the same.");
  const sb = await supabaseServer();
  const { data } = await sb.auth.getUser();
  const email = data.user?.email;
  if (!email) back("/account", "err", "Log in again and try once more.");
  const { error: wrong } = await sb.auth.signInWithPassword({ email, password: current });
  if (wrong) back("/account", "err", "Your current password is wrong.");
  const { error } = await sb.auth.updateUser({ password: next });
  if (error) back("/account", "err", "Could not change the password. Try another one.");
  back("/account", "ok", "Password changed. Use the new one next time you log in.");
}

/** Change your own name and job title. Role and branch stay with the owner. */
export async function saveMyDetails(formData: FormData) {
  await requireMe();
  const sb = await supabaseServer();
  const { error } = await sb.rpc("update_my_details", {
    p_full_name: String(formData.get("full_name") ?? ""),
    p_title: String(formData.get("title") ?? ""),
  });
  if (error) back("/account", "err", /name required/.test(error.message) ? "Type your name." : "Could not save. Try again.");
  back("/account", "ok", "Saved.");
}

/** Choose the screen language for this login (English, Somali or Swahili). Only your own. */
export async function saveMyLanguage(formData: FormData) {
  await requireMe();
  const locale = formData.get("locale");
  if (!isLocale(locale)) back("/account", "err", "Pick a language.");
  const sb = await supabaseServer();
  const { error } = await sb.rpc("set_my_locale", { p_locale: locale });
  const t = translator(locale);
  if (error) back("/account", "err", t("account.lang_failed"));
  (await cookies()).set("locale", locale, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  revalidatePath("/", "layout");
  back("/account", "ok", t("account.lang_saved"));
}
