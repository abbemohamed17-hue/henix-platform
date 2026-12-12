import { describe, expect, it } from "vitest";
import { brandOf, brandStyle, brandT, brandText, checkCompanyForm, HENIX_BRAND, hexToRgb01 } from "../../lib/company";

const bravo = brandOf({ name: "Bravo Mills Ltd", short_name: "Bravo", logo_url: null, primary_color: "#112233", accent_color: "#f2c14e", phone: "+254711000000", whatsapp: null });

describe("company branding", () => {
  it("no company row means the Henix defaults; Henix gets no extra colours", () => {
    expect(brandOf(null)).toBe(HENIX_BRAND);
    expect(brandOf({ name: "" })).toBe(HENIX_BRAND);
    expect(brandStyle(HENIX_BRAND)).toBeUndefined();
    expect(brandStyle(brandOf({ ...HENIX_BRAND, primary_color: "#1f5132" }))).toBeUndefined();
  });

  it("another company keeps its own values; bad values fall back", () => {
    expect(bravo).toMatchObject({ short_name: "Bravo", primary_color: "#112233", accent_color: "#F2C14E", logo_url: null });
    expect(brandStyle(bravo)).toEqual({ "--green": "#112233" });
    expect(brandOf({ name: "X", logo_url: "http://insecure/logo.png", primary_color: "red;}" })).toMatchObject(
      { short_name: "X", logo_url: null, primary_color: HENIX_BRAND.primary_color });
    expect(hexToRgb01("#FF0000")).toEqual([1, 0, 0]);
  });

  it("texts written for Henix speak for the company; Henix texts stay word for word", () => {
    const s = "Genuine Henix feed. Henix Group · call +254 746 818 815. Henix Feeds Mogadishu";
    expect(brandText(s, HENIX_BRAND)).toBe(s);
    expect(brandText(s, bravo)).toBe("Genuine Bravo feed. Bravo Mills Ltd · call +254711000000. Bravo Mills Ltd Mogadishu");
    const t = brandT((k: string) => `Message Henix about ${k}`, bravo);
    expect(t("x")).toBe("Message Bravo about x");
  });

  it("the settings form is checked", () => {
    const ok = { name: "Bravo Mills", short_name: "Bravo", logo_url: "", primary_color: "#112233", accent_color: "#445566" };
    expect(checkCompanyForm(ok)).toBeNull();
    expect(checkCompanyForm({ ...ok, name: "B" })).toMatch(/name/);
    expect(checkCompanyForm({ ...ok, logo_url: "http://x" })).toMatch(/https/);
    expect(checkCompanyForm({ ...ok, primary_color: "green" })).toMatch(/Colours/);
  });
});
