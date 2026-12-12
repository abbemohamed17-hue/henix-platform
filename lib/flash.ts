import { redirect } from "next/navigation";

/** Redirect back to a page with a message shown by <Flash>. */
export function back(path: string, kind: "ok" | "err", msg: string): never {
  // only same-site paths: never redirect to another site, even if a form field was tampered with
  if (!path.startsWith("/") || path.startsWith("//") || path.startsWith("/\\") || /[\t\r\n\\]/.test(path.slice(0, 3))) path = "/";
  const sep = path.includes("?") ? "&" : "?";
  redirect(`${path}${sep}${kind}=${encodeURIComponent(msg)}`);
}

export type SP = Promise<Record<string, string | string[] | undefined>>;
export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
