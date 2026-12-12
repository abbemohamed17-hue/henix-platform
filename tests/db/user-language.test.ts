import { describe, expect, it } from "vitest";
import { as, asAdmin, errorOf, inTx, one } from "./helpers";
import { makeWorld } from "./world";

describe("set_my_locale: each user picks their own language", () => {
  it("new and existing logins are English; a clerk switches only their own login", () => inTx(async (c) => {
    const w = await makeWorld(c);
    const loc = async (id: string) => (await one<{ locale: string }>(c, "select locale::text from profiles where id = $1", [id])).locale;
    expect(await loc(w.clerk.id)).toBe("en");
    expect(await loc(w.clerk2.id)).toBe("en");

    await as(c, w.clerk.id);
    await c.query("select set_my_locale('sw')");
    await asAdmin(c);
    expect(await loc(w.clerk.id)).toBe("sw");
    expect(await loc(w.clerk2.id)).toBe("en");

    await as(c, w.clerk.id);
    await c.query("select set_my_locale('so')");
    await asAdmin(c);
    expect(await loc(w.clerk.id)).toBe("so");
  }));

  it("a clerk cannot change another user's language by writing to profiles", () => inTx(async (c) => {
    const w = await makeWorld(c);
    await as(c, w.clerk.id);
    // no update policy for non-owners: zero rows change or the write is refused
    const err = await errorOf(c, "update profiles set locale = 'so' where id = $1", [w.clerk2.id]);
    const errOwn = await errorOf(c, "update profiles set locale = 'so', role = 'owner' where id = $1", [w.clerk.id]);
    await asAdmin(c);
    const other = await one<{ locale: string }>(c, "select locale::text from profiles where id = $1", [w.clerk2.id]);
    expect(other.locale).toBe("en");
    const own = await one<{ role: string }>(c, "select role::text from profiles where id = $1", [w.clerk.id]);
    expect(own.role).toBe("sales_clerk");
    expect([err, errOwn].every((e) => e === null || /permission|policy|not allowed/i.test(e))).toBe(true);
  }));

  it("anonymous callers, switched-off logins and unknown languages are refused", () => inTx(async (c) => {
    const w = await makeWorld(c);
    await as(c, null);
    expect(await errorOf(c, "select set_my_locale('sw')")).toMatch(/permission denied/);
    await as(c, w.inactive.id);
    expect(await errorOf(c, "select set_my_locale('sw')")).toMatch(/not allowed/);
    await as(c, w.clerk.id);
    expect(await errorOf(c, "select set_my_locale('fr')")).toMatch(/invalid input value/);
    await asAdmin(c);
    const inactive = await one<{ locale: string }>(c, "select locale::text from profiles where id = $1", [w.inactive.id]);
    expect(inactive.locale).toBe("en");
  }));
});
