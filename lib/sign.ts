import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

// Signed, expiring links so a customer can open an invoice / receipt PDF from WhatsApp
// without a login. The link names one document only.
// Own secret only: never the service key, so rotating one does not break or weaken the other.
const secret = () => process.env.PDF_LINK_SECRET || "";

export function signDoc(kind: string, id: string, days = 60) {
  const exp = Math.floor(Date.now() / 1000) + days * 86400;
  const sig = createHmac("sha256", secret()).update(`${kind}:${id}:${exp}`).digest("hex").slice(0, 32);
  return `${process.env.NEXT_PUBLIC_APP_URL ?? ""}/api/pdf/${kind}/${id}?exp=${exp}&sig=${sig}`;
}

export function verifyDoc(kind: string, id: string, exp: string | null, sig: string | null) {
  if (!exp || !sig || !secret()) return false;
  if (!/^\d{1,15}$/.test(exp)) return false; // a whole number of seconds, nothing else
  if (Number(exp) < Date.now() / 1000) return false;
  const want = createHmac("sha256", secret()).update(`${kind}:${id}:${exp}`).digest("hex").slice(0, 32);
  return want.length === sig.length && timingSafeEqual(Buffer.from(want), Buffer.from(sig));
}

/** A signed, expiring link to any public page that shows one record, e.g. a supplier statement. */
export function signLink(kind: string, id: string, path: string, days = 30) {
  const exp = Math.floor(Date.now() / 1000) + days * 86400;
  const sig = createHmac("sha256", secret()).update(`${kind}:${id}:${exp}`).digest("hex").slice(0, 32);
  return `${process.env.NEXT_PUBLIC_APP_URL ?? ""}${path}?exp=${exp}&sig=${sig}`;
}
