import { describe, expect, it } from "vitest";
import { bestBefore, expandLabels, labelCss, MAX_COPIES, MAX_LABELS, parseCopies, parseFormat, verifyUrl } from "../../lib/labels";

describe("bag labels", () => {
  it("reads the format, falling back to the big bag label", () => {
    expect(parseFormat("50x30")).toBe("50x30");
    expect(parseFormat("a4")).toBe("a4");
    expect(parseFormat("100x150")).toBe("100x150");
    expect(parseFormat("<script>")).toBe("100x150");
    expect(parseFormat(undefined)).toBe("100x150");
  });

  it("copies are a whole number from 1 to the limit", () => {
    expect(parseCopies("3")).toBe(3);
    expect(parseCopies("0")).toBe(1);
    expect(parseCopies("-4")).toBe(1);
    expect(parseCopies("2.5")).toBe(1);
    expect(parseCopies("abc")).toBe(1);
    expect(parseCopies("99999")).toBe(MAX_COPIES);
    expect(parseCopies(null)).toBe(1);
  });

  it("best before adds the shelf life, default 90 days", () => {
    expect(bestBefore("2026-12-01", 90)).toBe("2027-03-01");
    expect(bestBefore("2026-12-01", null)).toBe("2027-03-01");
    expect(bestBefore("2026-12-01", 30)).toBe("2026-12-31");
    expect(bestBefore("2028-02-28", 1)).toBe("2028-02-29");
    expect(bestBefore("nonsense", 90)).toBe("");
  });

  it("the QR link points at /v/<token> on the app", () => {
    expect(verifyUrl("https://app.henix.test/", "ab12")).toBe("https://app.henix.test/v/ab12");
    expect(verifyUrl("", "x y")).toBe("/v/x%20y");
  });

  it("repeats each lot by the copies and never runs away", () => {
    expect(expandLabels(["a", "b"], 2)).toEqual(["a", "a", "b", "b"]);
    expect(expandLabels(Array.from({ length: 20 }, (_, i) => i), MAX_COPIES)).toHaveLength(MAX_LABELS);
  });

  it("sets the printer page size for each format", () => {
    expect(labelCss("100x150")).toContain("size: 100mm 150mm");
    expect(labelCss("50x30")).toContain("size: 50mm 30mm");
    expect(labelCss("a4")).toContain("size: A4");
  });
});

describe("the verify page is public", () => {
  it("the proxy lets /v/<token> through without a login", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync("proxy.ts", "utf8")).toContain("/^\\/v\\//");
  });
});
