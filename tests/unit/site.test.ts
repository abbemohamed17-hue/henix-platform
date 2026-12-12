import { describe, expect, it } from "vitest";
import { isPublicSiteHost, publicSiteRewrite } from "../../lib/site";

const LIST = "henixfeeds.com, shop.henix.example";

describe("public website domain: / shows the landing page", () => {
  it("matches the listed domains, with or without www and port", () => {
    expect(isPublicSiteHost("henixfeeds.com", LIST)).toBe(true);
    expect(isPublicSiteHost("www.henixfeeds.com", LIST)).toBe(true);
    expect(isPublicSiteHost("HENIXFEEDS.COM:443", LIST)).toBe(true);
    expect(isPublicSiteHost("shop.henix.example", LIST)).toBe(true);
  });
  it("leaves the staff app host alone", () => {
    expect(isPublicSiteHost("henix-platform.vercel.app", LIST)).toBe(false);
    expect(isPublicSiteHost("evilhenixfeeds.com", LIST)).toBe(false);
    expect(isPublicSiteHost("henixfeeds.com", undefined)).toBe(false);
    expect(isPublicSiteHost(null, LIST)).toBe(false);
  });
  it("rewrites only the front page", () => {
    expect(publicSiteRewrite("henixfeeds.com", "/", LIST)).toBe("/feeds");
    expect(publicSiteRewrite("henixfeeds.com", "/shop/mog", LIST)).toBeNull();
    expect(publicSiteRewrite("henixfeeds.com", "/login", LIST)).toBeNull();
    expect(publicSiteRewrite("henix-platform.vercel.app", "/", LIST)).toBeNull();
  });
});
