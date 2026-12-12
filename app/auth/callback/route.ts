import { NextResponse, type NextRequest } from "next/server";
import { logActivity } from "@/app/actions/activity";
import { decideLanding, safeNext } from "@/lib/google";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";

const NOT_LINKED = "This Google account is not connected to a Henix login. Log in with your phone number first, then connect Google under My account.";

// Google sends the browser back here, both for "Log in with Google" and for
// "Connect Google" on the account page. The code is swapped for a session, then the
// session is only kept if it belongs to an invited, active Henix login.
export async function GET(req: NextRequest) {
  const url = req.nextUrl;
  const linking = url.searchParams.get("mode") === "link";
  const next = safeNext(url.searchParams.get("next"));
  const to = (path: string, msg?: string, kind: "ok" | "err" = "err") => {
    const dest = new URL(path, url.origin);
    if (msg) dest.searchParams.set(kind, msg);
    return NextResponse.redirect(dest);
  };
  const failPath = linking ? "/account" : "/login";

  const providerErr = url.searchParams.get("error_description") ?? url.searchParams.get("error");
  if (providerErr) {
    if (/already|exists|linked/i.test(providerErr)) return to(failPath, "This Google account is already connected to another Henix login.");
    // sign-ups are switched off in Supabase, so an unconnected Google account is refused there
    if (/sign.?ups?|not allowed/i.test(providerErr)) return to("/login", NOT_LINKED);
    return to(failPath, "Google sign-in was cancelled or failed. Try again.");
  }
  const code = url.searchParams.get("code");
  if (!code) return to(failPath, "Google sign-in failed. Try again.");

  const sb = await supabaseServer();
  const { data, error } = await sb.auth.exchangeCodeForSession(code);
  if (error || !data.user) return to(failPath, "Google sign-in failed. Try again.");
  const user = data.user;

  const { data: profile } = await sb.from("profiles").select("is_active").eq("id", user.id).maybeSingle();
  const landing = decideLanding({
    profile: profile ?? null,
    providers: (user.identities ?? []).map((i) => i.provider),
    createdAt: user.created_at ?? null,
  });

  if (landing.kind === "ok" && !linking) await logActivity("login", { how: "google" });
  if (landing.kind === "ok") return linking ? to("/account", "Google is connected. Next time you can log in with Google.", "ok") : to(next);

  await sb.auth.signOut();
  if (landing.kind === "inactive") return to("/login", "Your access has been turned off. Speak to the owner.");
  if (landing.deleteUser) await supabaseAdmin().auth.admin.deleteUser(user.id);
  return to("/login", NOT_LINKED);
}
