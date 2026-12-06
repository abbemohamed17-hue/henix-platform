import { en, so, type DictKey } from "./dict";

export type Locale = "so" | "en";

/** Somali is switched off: the app runs in English only. The Somali texts stay in dict.ts;
 *  set this to true to bring back the language switch. */
export const SOMALI_ENABLED = false;
export type T = (key: DictKey, vars?: Record<string, string | number>) => string;

export function translator(locale: Locale): T {
  const dict = locale === "en" ? en : so;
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
  if (/credit limit/i.test(m)) return t("err.credit_limit");
  return t("err.generic", { what: m });
}

export type { DictKey };
