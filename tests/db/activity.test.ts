import { describe, expect, it } from "vitest";
import { as, asAdmin, inTx, one } from "./helpers";
import { makeWorld } from "./world";

describe("log_activity: login, branch switch and share taps go to audit_log", () => {
  it("an active user logs a branch switch and a share; only the owner reads them", () => inTx(async (c) => {
    const w = await makeWorld(c);
    await as(c, w.owner.id);
    await c.query("select log_activity('branch_switch', $1, '{}'::jsonb)", [w.ngo]);
    await as(c, w.clerk.id);
    await c.query("select log_activity('share', $1, $2::jsonb)", [w.mog, JSON.stringify({ what: "WhatsApp: order link", page: "/links" })]);
    // unknown branch id is kept as null, not refused
    await c.query("select log_activity('login', '00000000-0000-0000-0000-000000000000', '{}'::jsonb)");
    await asAdmin(c);
    const r = await one<{ n: string; sw: string; sh: string; nul: string }>(c, `select count(*) n,
        count(*) filter (where action = 'branch_switch' and branch_id = $1 and actor_id = $2) sw,
        count(*) filter (where action = 'share' and new ->> 'what' = 'WhatsApp: order link') sh,
        count(*) filter (where action = 'login' and branch_id is null) nul
      from audit_log where table_name = 'activity'`, [w.ngo, w.owner.id]);
    expect(r).toEqual({ n: "3", sw: "1", sh: "1", nul: "1" });
    // a clerk cannot read the log
    await as(c, w.clerk.id);
    const seen = await one<{ n: string }>(c, "select count(*) n from audit_log where table_name = 'activity'");
    expect(seen.n).toBe("0");
  }));

  it("refuses unknown kinds, bad detail, switched-off logins and anonymous callers", () => inTx(async (c) => {
    const w = await makeWorld(c);
    await as(c, w.clerk.id);
    await c.query("savepoint a");
    await expect(c.query("select log_activity('delete_everything')")).rejects.toThrow(/unknown kind/);
    await c.query("rollback to savepoint a");
    await expect(c.query("select log_activity('share', null, '[1]'::jsonb)")).rejects.toThrow(/bad detail/);
    await c.query("rollback to savepoint a");
    await expect(c.query("select log_activity('share', null, $1::jsonb)", [JSON.stringify({ x: "y".repeat(3000) })])).rejects.toThrow(/bad detail/);
    await c.query("rollback to savepoint a");
    await as(c, w.inactive.id);
    await expect(c.query("select log_activity('login')")).rejects.toThrow(/not allowed/);
    await c.query("rollback to savepoint a");
    await as(c, null);
    await expect(c.query("select log_activity('login')")).rejects.toThrow(/permission denied/);
  }));
});
