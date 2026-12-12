"use server";
import { cookies } from "next/headers";
import { SOMALI_ENABLED } from "@/lib/i18n";
import { redirect } from "next/navigation";
import { back } from "@/lib/flash";
import { normalizePhone, phoneToEmail } from "@/lib/phone";
import { getT } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { clientIp } from "@/lib/ip";

export async function acceptInvite(formData: FormData) {
  const t = await getT();
  const token = String(formData.get("token") ?? "");
  const path = `/invite/${token}`;
  const password = String(formData.get("password") ?? "");
  const locale = SOMALI_ENABLED && formData.get("locale") === "so" ? "so" : "en";
  if (password.length < 8) back(path, "err", t("invite.password_short"));
  if (password !== formData.get("password2")) back(path, "err", t("invite.password_mismatch"));

  const admin = supabaseAdmin();
  const { data: ok } = await admin.rpc("rate_limit_hit", { p_key: `invite-ip:${await clientIp()}`, p_max: 10, p_window_seconds: 900 });
  if (!ok) back(path, "err", "Too many tries. Wait 15 minutes and try again.");
  const { data: inv } = await admin.rpc("invite_preview", { p_token: token });
  if (!inv?.valid) back(path, "err", t("invite.invalid"));

  const phone = inv.role === "accountant" ? null : normalizePhone(String(formData.get("phone") ?? ""));
  if (phone && !/^\+\d{9,15}$/.test(phone)) back(path, "err", "Type your phone number with country code, e.g. +252 61 234 5678.");
  const email = inv.role === "accountant" ? String(inv.email).toLowerCase() : phoneToEmail(phone!);

  const { data: created, error } = await admin.auth.admin.createUser({
    email, password, email_confirm: true, user_metadata: { full_name: inv.full_name },
  });
  if (error || !created.user) back(path, "err", /already|exists|registered/i.test(error?.message ?? "") ? t("invite.phone_taken") : t("err.generic", { what: error?.message ?? "" }));

  const { error: accErr } = await admin.rpc("accept_invite", {
    p_token: token, p_user_id: created.user.id, p_phone: phone,
    p_email: inv.role === "accountant" ? email : null, p_locale: locale,
  });
  if (accErr) {
    await admin.auth.admin.deleteUser(created.user.id); // invite used meanwhile: undo the login
    back(path, "err", t("invite.invalid"));
  }

  (await cookies()).set("locale", locale, { path: "/", maxAge: 60 * 60 * 24 * 365 });
  const sb = await supabaseServer();
  await sb.auth.signInWithPassword({ email, password });
  redirect("/");
}
