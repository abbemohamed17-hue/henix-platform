import { describe, expect, it } from "vitest";
import { decideLanding, safeNext } from "../../lib/google";

const now = Date.parse("2026-12-08T12:00:00Z");
const justNow = "2026-12-08T11:59:30Z";
const lastYear = "2025-12-08T12:00:00Z";

describe("Google landing: only invited, active logins get in", () => {
  it("lets an active profile in", () => {
    expect(decideLanding({ profile: { is_active: true }, providers: ["email", "google"], createdAt: lastYear, now })).toEqual({ kind: "ok" });
  });
  it("turns away a profile that was switched off", () => {
    expect(decideLanding({ profile: { is_active: false }, providers: ["email", "google"], createdAt: lastYear, now })).toEqual({ kind: "inactive" });
  });
  it("refuses a Google account with no Henix login and removes the bare user Supabase made", () => {
    expect(decideLanding({ profile: null, providers: ["google"], createdAt: justNow, now })).toEqual({ kind: "not_linked", deleteUser: true });
  });
  it("never deletes a password login that has no profile yet (half-finished invite)", () => {
    expect(decideLanding({ profile: null, providers: ["email"], createdAt: justNow, now })).toEqual({ kind: "not_linked", deleteUser: false });
    expect(decideLanding({ profile: null, providers: ["email", "google"], createdAt: justNow, now })).toEqual({ kind: "not_linked", deleteUser: false });
  });
  it("never deletes an old user, even Google-only", () => {
    expect(decideLanding({ profile: null, providers: ["google"], createdAt: lastYear, now })).toEqual({ kind: "not_linked", deleteUser: false });
    expect(decideLanding({ profile: null, providers: ["google"], createdAt: null, now })).toEqual({ kind: "not_linked", deleteUser: false });
  });
});

describe("safeNext: no open redirect after Google", () => {
  it.each([
    [null, "/"], ["", "/"], ["https://evil.example", "/"], ["//evil.example", "/"], ["/\\evil.example", "/"],
    ["/\t/evil.example", "/"], ["/\n/evil.example", "/"], ["/\r/evil.example", "/"], ["/ /evil.example", "/"],
    ["/orders", "/orders"], ["/orders?x=1", "/orders?x=1"],
  ])("%s -> %s", (input, out) => expect(safeNext(input)).toBe(out));
});
