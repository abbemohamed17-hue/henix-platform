import { describe, expect, it } from "vitest";
import { DEMO_SITE_ACCOUNTS, DEMO_SITE_DEPTS, isSendLink } from "@/lib/demo-site";
import { emailConfig } from "@/lib/morning";
import { DEMO_USERS, MILL_CODE, SALES_CODE } from "../../scripts/demo/seed-lib.mjs";

describe("demo site", () => {
  it("the login buttons use exactly the logins the seed makes", () => {
    const seeded = new Set(DEMO_USERS.map((u) => u.email));
    for (const a of DEMO_SITE_ACCOUNTS) expect(seeded.has(a.login), a.login).toBe(true);
    expect(DEMO_SITE_DEPTS.map((d) => d.code).sort()).toEqual([MILL_CODE, SALES_CODE].sort());
    for (const a of DEMO_SITE_ACCOUNTS) expect([MILL_CODE, SALES_CODE]).toContain(a.dept);
  });

  it("WhatsApp and email links are recognised, ordinary links are not", () => {
    for (const h of ["https://wa.me/252615550101?text=hi", "https://wa.me/?text=x", "http://api.whatsapp.com/send?phone=1", "//wa.me/1",
      "whatsapp://send?text=x", "mailto:a@b.co", "MAILTO:a@b.co", " sms:+1"]) expect(isSendLink(h), h).toBe(true);
    for (const h of ["/orders", "https://example.com/wa.me", "https://wa.me.evil.test/", "tel:+252615550101", "", null, undefined])
      expect(isSendLink(h), String(h)).toBe(false);
  });

  it("the morning email is off on the demo site even with a key", () => {
    const env = { RESEND_API_KEY: "re_x", MORNING_REPORT_TO: "owner@henix.test" };
    expect(emailConfig(env)).not.toBeNull();
    expect(emailConfig({ ...env, DEMO_MODE: "1" })).toBeNull();
    expect(emailConfig({ ...env, DEMO_MODE: "0" })).not.toBeNull();
  });
});
