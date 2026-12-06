import type { Locale } from "./i18n";

export const pname = (p: { name: string; name_so?: string | null } | null | undefined, locale: Locale) =>
  !p ? "" : locale === "so" && p.name_so ? p.name_so : p.name;

export const fmtDate = (d: string | Date | null | undefined) => {
  if (!d) return "";
  const x = typeof d === "string" ? new Date(d.length === 10 ? d + "T00:00:00Z" : d) : d;
  return x.toISOString().slice(0, 10);
};
export const fmtDateTime = (d: string | null | undefined) =>
  d ? new Date(d).toISOString().slice(0, 16).replace("T", " ") : "";

export const appUrl = () => process.env.NEXT_PUBLIC_APP_URL ?? "";
