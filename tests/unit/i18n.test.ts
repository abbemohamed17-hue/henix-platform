import { describe, expect, it } from "vitest";
import { DICTS, LOCALES, asLocale, en, translator, type DictKey } from "@/lib/i18n";
import { MENU_DESC } from "@/lib/i18n/screens";
import { META } from "@/lib/menu";

const keys = Object.keys(en) as DictKey[];
const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
// names, brands and codes that are the same in every language
const SAME_EVERYWHERE = new Set<DictKey>([
  "app.name", "lang.so", "lang.en", "lang.sw", "common.download_pdf", "menu.crm",
  "method.evc_plus", "method.zaad", "method.edahab", "method.mpesa",
]);

describe("translations", () => {
  for (const loc of LOCALES) {
    it(`${loc}: every key is there, not empty, with the same {placeholders} as English`, () => {
      const d = DICTS[loc];
      const missing = keys.filter((k) => !d[k]?.trim());
      expect(missing).toEqual([]);
      const wrong = keys.filter((k) => holes(d[k]!).join() !== holes(en[k]).join());
      expect(wrong).toEqual([]);
    });
  }

  for (const loc of ["so", "sw"] as const) {
    it(`${loc}: no text is just the English copy (except names and codes)`, () => {
      const copies = keys.filter((k) => !SAME_EVERYWHERE.has(k) && DICTS[loc][k] === en[k] && /[a-z]{3}/i.test(en[k]));
      expect(copies).toEqual([]);
    });

    it(`${loc}: every home module has a description`, () => {
      expect(Object.keys(META).filter((h) => !MENU_DESC[loc][h]?.trim())).toEqual([]);
    });
  }

  it("English is the default and unknown languages fall back to it", () => {
    expect(asLocale(undefined)).toBe("en");
    expect(asLocale("fr")).toBe("en");
    expect(asLocale("sw")).toBe("sw");
    expect(translator("sw")("common.save")).toBe("Hifadhi");
    expect(translator("so")("common.save")).toBe("Kaydi");
    expect(translator("en")("home.k_bags", { n: 5 })).toBe("5 bags");
    expect(translator("sw")("home.k_bags", { n: 5 })).toBe("magunia 5");
  });
});
