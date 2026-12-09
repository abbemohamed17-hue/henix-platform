import { createHmac } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const SECRET = "test-secret";
const sigFor = (kind: string, id: string, exp: string) => createHmac("sha256", SECRET).update(`${kind}:${id}:${exp}`).digest("hex").slice(0, 32);

describe("verifyDoc", () => {
  let verifyDoc: typeof import("../../lib/sign").verifyDoc;
  beforeAll(async () => {
    process.env.PDF_LINK_SECRET = SECRET;
    ({ verifyDoc } = await import("../../lib/sign"));
  });
  const future = String(Math.floor(Date.now() / 1000) + 3600);

  it("accepts a valid, unexpired link", () => expect(verifyDoc("invoice", "x", future, sigFor("invoice", "x", future))).toBe(true));
  it("refuses an expired link", () => {
    const old = String(Math.floor(Date.now() / 1000) - 10);
    expect(verifyDoc("invoice", "x", old, sigFor("invoice", "x", old))).toBe(false);
  });
  it("refuses a non-numeric or odd exp even when the signature matches it", () => {
    for (const exp of ["abc", "NaN", "Infinity", "1e99", "12.5", "-5", "0x10", "", " 99999999999 "]) {
      expect(verifyDoc("invoice", "x", exp, sigFor("invoice", "x", exp)), exp).toBe(false);
    }
  });
  it("refuses a wrong signature or a different document", () => {
    expect(verifyDoc("invoice", "x", future, "0".repeat(32))).toBe(false);
    expect(verifyDoc("invoice", "y", future, sigFor("invoice", "x", future))).toBe(false);
  });
});
