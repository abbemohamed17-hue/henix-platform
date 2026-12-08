import type { Locale } from "./i18n";

export const pname = (p: { name: string; name_so?: string | null } | null | undefined, locale: Locale) =>
  !p ? "" : locale === "so" && p.name_so ? p.name_so : p.name;

/** Both branches (Mogadishu, Nairobi) are on East Africa Time, UTC+3 all year. Dates and "today"
 *  are shown in that zone, never in the server's UTC. */
export const TZ = "Africa/Nairobi";
const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const hm = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });

/** Today's date in East Africa Time as YYYY-MM-DD (for date inputs and "today" filters). */
export const todayLocal = (now: Date = new Date()) => ymd.format(now);

export const fmtDate = (d: string | Date | null | undefined) => {
  if (!d) return "";
  if (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)) return d; // a date column: no time zone
  const x = typeof d === "string" ? new Date(d) : d;
  return Number.isNaN(x.getTime()) ? "" : ymd.format(x);
};
export const fmtDateTime = (d: string | null | undefined) => {
  if (!d) return "";
  const x = new Date(d);
  return Number.isNaN(x.getTime()) ? "" : `${ymd.format(x)} ${hm.format(x)}`;
};

export const appUrl = () => process.env.NEXT_PUBLIC_APP_URL ?? "";

/** A YYYY-MM-DD value from a URL or form, or the fallback when it is missing or not a real date. */
export const isoDateOr = (v: string | null | undefined, fallback: string) =>
  v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(v + "T00:00:00Z").getTime()) ? v : fallback;
