import { describe, expect, it } from "vitest";
import { scrub, scrubPath } from "../../lib/scrub";

describe("scrub", () => {
  it("removes e-mails, phones, tokens, ids and JWTs", () => {
    const s = scrub("user p252610000001@phone.henix.app phone +252 61 555 0001 token " + "ab".repeat(32) +
      " id 3d2d803a-117c-43cc-8af2-04ddc731423c jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc-def");
    expect(s).not.toMatch(/2526100|henix\.app|5550001|abab|3d2d803a|eyJ/);
  });
  it("drops the query string and the private part of public links", () => {
    expect(scrubPath("/o/" + "f".repeat(64) + "?name=Hodan&phone=0615")).toBe("/o/[token]");
    expect(scrubPath("/invite/abc123def?x=1")).toBe("/invite/[token]");
    expect(scrubPath("/orders/3d2d803a-117c-43cc-8af2-04ddc731423c")).toBe("/orders/[id]");
  });
  it("caps the length", () => expect(scrub("x".repeat(5000)).length).toBe(500));
});
