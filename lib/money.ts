// Money is always integer minor units (cents). Never floats.

/** Largest amount accepted anywhere: 10,000,000.00 (1e9 minor units). */
export const MAX_MINOR = 1_000_000_000;

/**
 * "12.5" -> 1250, "1,200.00" -> 120000, "12,50" -> 1250 (a single comma and 1-2 digits is a decimal point).
 * A comma is a thousands separator only in groups of three ("1,250", "1,200,000.50").
 * Returns null for anything else, and for amounts above 10,000,000.00.
 */
export function toMinor(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  let s = String(input).trim().replace(/\s/g, "");
  if (s === "") return null;
  if (typeof input === "number") {
    if (!Number.isFinite(input) || input < 0) return null;
    // a number cell from Excel: go through a fixed 2-decimal string, never float maths on cents
    s = input.toFixed(2);
  } else if (s.includes(",")) {
    if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(s)) s = s.replace(/,/g, "");
    else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(",", ".");
    else return null;
  }
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const whole = Number(m[1]);
  const frac = Number((m[2] ?? "").padEnd(2, "0"));
  const v = whole * 100 + frac;
  return Number.isSafeInteger(v) && v <= MAX_MINOR ? v : null;
}

export function formatMinor(minor: number | bigint | string | null | undefined, currency = "USD"): string {
  const n = BigInt(minor ?? 0);
  const neg = n < 0n;
  const abs = neg ? -n : n;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = (abs % 100n).toString().padStart(2, "0");
  const sym = currency === "USD" ? "$" : currency + " ";
  return `${neg ? "-" : ""}${sym}${whole}.${frac}`;
}

/** Most bags on one line (a truck carries a few hundred). The database has the same limit. */
export const MAX_BAGS = 100000;

/** Whole bags only, at most MAX_BAGS. */
export function toBags(input: unknown): number | null {
  if (input === null || input === undefined || input === "") return null;
  const s = String(input).trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n <= MAX_BAGS ? n : null;
}

/** Payment terms an invoice can have, in days. 0 = pay on the spot. */
export const TERMS = [0, 7, 14, 30] as const;
export const termsLabel = (days: number | null | undefined) => (!days ? "On the spot" : `${days} days`);
