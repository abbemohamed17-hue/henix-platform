// The public Henix website (landing page + web shop). When a visitor comes in on one of the
// public domains (for example henixfeeds.com), "/" shows the landing page instead of the staff
// login. The domains are listed in the env var PUBLIC_SITE_HOSTS (comma separated); the staff
// app keeps working on every other host, and the landing page is always at /feeds.

export const LANDING_PATH = "/feeds";

const clean = (h: string) => h.trim().toLowerCase().replace(/:\d+$/, "").replace(/^www\./, "");

/** True when the request's host is one of the public website domains. */
export function isPublicSiteHost(host: string | null | undefined, list: string | undefined): boolean {
  if (!host || !list) return false;
  const h = clean(host);
  return list.split(",").map(clean).filter(Boolean).includes(h);
}

/** The path to rewrite to on a public website domain, or null to leave the request alone. */
export function publicSiteRewrite(host: string | null | undefined, path: string, list: string | undefined): string | null {
  if (!isPublicSiteHost(host, list)) return null;
  return path === "/" ? LANDING_PATH : null;
}
