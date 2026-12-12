// Company branding (F5: several feed mills on one platform). Every company has a name, a short
// name for the app bar, a logo, two colours and a phone. Henix is the first company; its values
// are the defaults, so a page that cannot tell the company looks exactly like it did before.

export type Brand = {
  name: string;          // on documents and public pages: "Henix Feeds"
  short_name: string;    // in the app bar and titles: "Henix"
  logo_url: string | null;
  primary_color: string; // "#1F5132"
  accent_color: string;  // "#F2C14E"
  phone: string | null;
  whatsapp: string | null;
};

export const HENIX_BRAND: Brand = {
  name: "Henix Feeds",
  short_name: "Henix",
  logo_url: "https://henixgroup.co.ke/wp-content/uploads/2024/01/henix-green.png",
  primary_color: "#1F5132",
  accent_color: "#F2C14E",
  phone: null,
  whatsapp: null,
};

const HEX = /^#[0-9A-Fa-f]{6}$/;

/** A company row (or nothing) as a complete brand. No row at all means the platform default. */
export function brandOf(row: Partial<Brand> | null | undefined): Brand {
  if (!row || !row.name) return HENIX_BRAND;
  return {
    name: row.name,
    short_name: row.short_name || row.name,
    logo_url: row.logo_url?.startsWith("https://") ? row.logo_url : null,
    primary_color: row.primary_color && HEX.test(row.primary_color) ? row.primary_color.toUpperCase() : HENIX_BRAND.primary_color,
    accent_color: row.accent_color && HEX.test(row.accent_color) ? row.accent_color.toUpperCase() : HENIX_BRAND.accent_color,
    phone: row.phone ?? null,
    whatsapp: row.whatsapp ?? null,
  };
}

/** CSS variables for a brand: only the colours that differ from the stylesheet (so Henix pages are unchanged). */
export function brandStyle(b: Brand): Record<string, string> | undefined {
  const s: Record<string, string> = {};
  if (b.primary_color.toUpperCase() !== HENIX_BRAND.primary_color) s["--green"] = b.primary_color;
  if (b.accent_color.toUpperCase() !== HENIX_BRAND.accent_color) s["--accent"] = b.accent_color;
  return Object.keys(s).length ? s : undefined;
}

/** "#1F5132" -> [r, g, b] from 0 to 1 (for the PDF header band). */
export function hexToRgb01(hex: string): [number, number, number] {
  const h = HEX.test(hex) ? hex : HENIX_BRAND.primary_color;
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
}

/** Settings form: check the values before they go to the database (which checks them again). */
export function checkCompanyForm(v: { name: string; short_name: string; logo_url: string; primary_color: string; accent_color: string }): string | null {
  if (v.name.trim().length < 2 || v.name.trim().length > 80) return "Write the company name (2 to 80 letters).";
  if (!v.short_name.trim() || v.short_name.trim().length > 30) return "Write a short name for the app bar (up to 30 letters).";
  if (v.logo_url && !/^https:\/\/\S+$/.test(v.logo_url)) return "The logo address must start with https://";
  if (!HEX.test(v.primary_color) || !HEX.test(v.accent_color)) return "Colours are written like #1F5132.";
  return null;
}

const HENIX_PHONE_TEXT = "+254 746 818 815";

/**
 * Texts in the dictionary name Henix (they were written for Henix). For another company the
 * same texts carry that company's name and phone instead; for Henix nothing changes.
 */
export function brandText(s: string, b: Brand): string {
  if (b.name === HENIX_BRAND.name && b.short_name === HENIX_BRAND.short_name) return s;
  return s.replaceAll("Henix Group", b.name).replaceAll("Henix Feeds", b.name).replaceAll("Henix", b.short_name)
    .replaceAll(HENIX_PHONE_TEXT, b.phone ?? b.whatsapp ?? "");
}

/** A translator that speaks for the given company (see brandText). */
export function brandT<A extends unknown[]>(t: (...a: A) => string, b: Brand): (...a: A) => string {
  return (...a: A) => brandText(t(...a), b);
}
