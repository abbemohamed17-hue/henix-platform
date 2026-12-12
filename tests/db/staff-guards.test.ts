import { describe, expect, it } from "vitest";
import { as, asAdmin, asService, errorOf, getPool, inTx, one } from "./helpers";
import { makeWorld } from "./world";

describe("last active owner", () => {
  it("cannot be switched off, demoted or deleted, even by themselves over REST", () => inTx(async (c) => {
    const w = await makeWorld(c);
    await as(c, w.owner.id);
    expect(await errorOf(c, "update profiles set is_active = false where id = $1", [w.owner.id])).toMatch(/one active owner/);
    expect(await errorOf(c, "update profiles set role = 'hr' where id = $1", [w.owner.id])).toMatch(/one active owner/);
    expect(await errorOf(c, "delete from profiles where id = $1", [w.owner.id])).toMatch(/one active owner|permission|violates/);
    await asAdmin(c);
    expect((await one<{ is_active: boolean; role: string }>(c, "select is_active, role from profiles where id = $1", [w.owner.id]))).toEqual({ is_active: true, role: "owner" });
  }));

  it("a second owner can be demoted, and then the first is protected again", () => inTx(async (c) => {
    const w = await makeWorld(c);
    await asAdmin(c);
    const o2 = (await one<{ id: string }>(c, "insert into auth.users (id, email) values (gen_random_uuid(), 'o2@test.local') returning id")).id;
    const st = (await one<{ id: string }>(c, "insert into staff (full_name, branch_id) values ('Owner 2', $1) returning id", [w.mog])).id;
    await c.query("insert into profiles (id, staff_id, full_name, role, is_active) values ($1, $2, 'Owner 2', 'owner', true)", [o2, st]);
    await as(c, w.owner.id);
    expect(await errorOf(c, "update profiles set is_active = false where id = $1", [o2])).toBeNull();
    expect(await errorOf(c, "update profiles set is_active = false where id = $1", [w.owner.id])).toMatch(/one active owner/);
  }));
});

describe("staff row drives the login", () => {
  it("switching staff off switches the login off; moving staff moves the login's branch", () => inTx(async (c) => {
    const w = await makeWorld(c);
    await as(c, w.owner.id);
    await c.query("update staff set branch_id = $1 where id = $2", [w.thr, w.clerk.staffId]);
    await c.query("update staff set is_active = false where id = $1", [w.clerk.staffId]);
    await asAdmin(c);
    expect(await one(c, "select is_active, branch_id from profiles where id = $1", [w.clerk.id])).toEqual({ is_active: false, branch_id: w.thr });
    const a = await one<{ n: string }>(c, "select count(*) n from audit_log where table_name = 'profiles' and row_id = $1 and action = 'update'", [w.clerk.id]);
    expect(Number(a.n)).toBeGreaterThanOrEqual(2);
  }));

  it("switching off the staff row of the last owner is refused", () => inTx(async (c) => {
    const w = await makeWorld(c);
    await as(c, w.owner.id);
    expect(await errorOf(c, "update staff set is_active = false where id = $1", [w.owner.staffId])).toMatch(/one active owner/);
  }));
});

describe("staff numbers", () => {
  it("auto numbers skip a number typed by hand ahead of the counter", () => inTx(async (c) => {
    const w = await makeWorld(c);
    await asAdmin(c);
    const next = await one<{ n: string }>(c, "select (select coalesce(max(last_number),0) from doc_numbers where doc_type = 'EMP') + 1 as n");
    await c.query("insert into staff (staff_no, full_name, branch_id) values ($1, 'Manual', $2)", ["EMP-" + String(Number(next.n)).padStart(4, "0"), w.mog]);
    const s = await one<{ staff_no: string }>(c, "insert into staff (staff_no, full_name, branch_id) values ('', 'Auto', $1) returning staff_no", [w.mog]);
    expect(s.staff_no).toMatch(/^EMP-\d{4}$/);
  }));

  it("a number never changes and staff rows are never deleted", () => inTx(async (c) => {
    const w = await makeWorld(c);
    await as(c, w.owner.id);
    expect(await errorOf(c, "update staff set staff_no = 'EMP-9999' where id = $1", [w.clerk.staffId])).toMatch(/cannot be changed/);
    expect(await errorOf(c, "delete from staff where id = $1", [w.clerk.staffId])).toMatch(/never deleted|permission|violates/);
    await asAdmin(c);
    expect(await errorOf(c, "delete from staff where id = $1", [w.clerk.staffId])).toMatch(/never deleted/);
  }));
});

describe("rate_limit_hit", () => {
  it("lets exactly p_max through when tried in parallel", async () => {
    const pool = getPool();
    const key = "test-par:" + crypto.randomUUID();
    const results = await Promise.all(Array.from({ length: 30 }, async () => {
      const c = await pool.connect();
      try {
        await c.query("begin");
        await asService(c);
        const r = await c.query("select rate_limit_hit($1, 8, 60) as ok", [key]);
        await c.query("commit");
        return r.rows[0].ok as boolean;
      } finally { c.release(); }
    }));
    expect(results.filter(Boolean).length).toBe(8);
    await pool.query("delete from rate_limit_hits where key = $1", [key]);
  });
});
