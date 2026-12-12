import { headers } from "next/headers";

/**
 * Google sign-in is an extra way into an EXISTING Henix login. It never creates a
 * login or a role: an invite does that. Shown only when GOOGLE_LOGIN=on (set it after
 * the Google provider is switched on in Supabase, so no broken button goes live).
 */
export const googleEnabled = () => process.env.GOOGLE_LOGIN === "on";

/** The site's own origin, for the OAuth redirect back. */
export async function siteOrigin() {
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

/** Only same-site paths after the callback: never an open redirect. */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return "/";
  // tab, newline, spaces and other control characters are stripped by browsers: "/\t/evil.com" becomes "//evil.com"
  for (const ch of next) {
    const n = ch.codePointAt(0)!;
    if (n <= 0x20 || (n >= 0x7f && n <= 0x9f)) return "/";
  }
  try {
    if (new URL(next, "http://x").origin !== "http://x") return "/";
  } catch {
    return "/";
  }
  return next;
}

export type Landing =
  | { kind: "ok" }
  | { kind: "not_linked"; deleteUser: boolean }
  | { kind: "inactive" };

/**
 * What to do after Google hands a session back.
 * - A profile exists and is active: let them in.
 * - A profile exists but is turned off: sign out.
 * - No profile: this Google account is not connected to any Henix login. Supabase made a
 *   bare auth user for it; remove that user, but only when it is Google-only and brand new,
 *   so a half-finished invite (password login, profile not yet written) is never touched.
 */
export function decideLanding(input: {
  profile: { is_active: boolean } | null;
  providers: string[];
  createdAt: string | null;
  now?: number;
}): Landing {
  if (input.profile) return input.profile.is_active ? { kind: "ok" } : { kind: "inactive" };
  const googleOnly = input.providers.length > 0 && input.providers.every((p) => p === "google");
  const age = (input.now ?? Date.now()) - (input.createdAt ? Date.parse(input.createdAt) : 0);
  return { kind: "not_linked", deleteUser: googleOnly && age >= 0 && age < 10 * 60 * 1000 };
}
