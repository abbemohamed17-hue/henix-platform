import { describe, expect, it } from "vitest";
import { loginCandidates } from "../../lib/phone";

describe("loginCandidates", () => {
  it("full Kenyan number", () => expect(loginCandidates("+254 746 818 815")).toEqual(["p254746818815@phone.henix.app"]));
  it("Kenyan number without plus", () => expect(loginCandidates("254746818815")).toEqual(["p254746818815@phone.henix.app"]));
  it("local 07.. tries Somali then Kenyan", () =>
    expect(loginCandidates("0746818815")).toEqual(["p252746818815@phone.henix.app", "p254746818815@phone.henix.app"]));
  it("00 prefix is international", () => expect(loginCandidates("00254746818815")).toEqual(["p254746818815@phone.henix.app"]));
  it("email unchanged", () => expect(loginCandidates(" Acc@X.com ")).toEqual(["acc@x.com"]));
});
