"use server";
import { redirect } from "next/navigation";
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
