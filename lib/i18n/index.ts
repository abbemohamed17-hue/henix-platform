import { en as enBase, so as soBase } from "./dict";
import { enScreens, soScreens, swScreens } from "./screens";
import { sw as swBase } from "./sw";
import { isInternalError } from "../public-errors";

/** Languages a user can pick under My account. English is the default for everyone. */
export const LOCALES = ["en", "so", "sw"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";
/** Each language written in itself, for the picker. */
export const LOCALE_NAMES: Record<Locale, string> = { en: "English", so: "Soomaali", sw: "Kiswahili" };
export const LOCALE_SHORT: Record<Locale, string> = { en: "EN", so: "SO", sw: "SW" };

export const isLocale = (v: unknown): v is Locale => typeof v === "string" && (LOCALES as readonly string[]).includes(v);
export const asLocale = (v: unknown): Locale => (isLocale(v) ? v : DEFAULT_LOCALE);

export const en = { ...enBase, ...enScreens } as const;
export type DictKey = keyof typeof en;
/** Somali and Swahili. A key missing here falls back to English on screen; the unit test
 *  tests/unit/i18n.test.ts makes sure no key is missing. */
export const DICTS: Record<Locale, Partial<Record<DictKey, string>>> = {
  en,
  so: { ...soBase, ...soScreens },
  sw: { ...swBase, ...swScreens },
};

export type T = (key: DictKey, vars?: Record<string, string | number>) => string;

export function translator(locale: Locale): T {
  const dict = DICTS[locale] ?? en;
  return (key, vars) => {
    let s: string = dict[key] ?? en[key] ?? key;
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
    return s;
  };
}

/** Database error -> plain sentence in the user's language. */
export function dbError(t: T, message: string | undefined | null): string {
  const m = message ?? "";
  if (/not allowed|row-level security|permission denied/i.test(m)) return t("err.not_allowed");
  const stock = /not enough stock: (.*)/i.exec(m);
  if (stock) return t("err.not_enough_stock", { what: stock[1] });
  if (/not enough (bags|stock)/i.test(m)) return t("err.not_enough_stock", { what: "" });
  if (/credit blocked: .*overdue/i.test(m)) return t("err.credit_overdue");
  if (/credit limit/i.test(m)) return t("err.credit_limit");
  // never show internal database details (constraint names, types) to staff either
  return t("err.generic", { what: isInternalError(m) ? t("err.not_accepted") : m });
}
