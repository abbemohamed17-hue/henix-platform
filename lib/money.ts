// Money is always integer minor units (cents). Never floats.

/** "12.5" -> 1250, "1,200.00" -> 120000. Returns null for anything that is not a plain amount. */
export function toMinor(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  let s = String(input).trim().replace(/[,\s]/g, "");
  if (s === "") return null;
  if (typeof input === "number") {
    if (!Number.isFinite(input) || input < 0) return null;
    // a number cell from Excel: go through a fixed 2-decimal string, never float maths on cents
    s = input.toFixed(2);
  }
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const whole = Number(m[1]);
  const frac = Number((m[2] ?? "").padEnd(2, "0"));
  const v = whole * 100 + frac;
  return Number.isSafeInteger(v) ? v : null;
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

/** Whole bags only. */
export function toBags(input: unknown): number | null {
  if (input === null || input === undefined || input === "") return null;
  const s = String(input).trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}
