import { describe, expect, it } from "vitest";
import { as, asAdmin, errorOf, inTx, one } from "./helpers";
import { makeWorld, user } from "./world";

describe("morning board: important messages and lockouts", () => {
  it("managers post messages with a validity period; sales clerks and other branches cannot; nobody deletes", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      const mech = await user(c, { role: "mechanic", branch: w.mog, name: "Mechanic MOG" });
      await as(c, w.clerk.id);
      expect(await errorOf(c, "insert into site_messages (branch_id, title, valid_to) values ($1,'Hello', current_date)", [w.mog]))
        .toMatch(/row-level security/);
      await as(c, mech.id);
      const id = (await one<{ id: string }>(c,
        "insert into site_messages (branch_id, title, level, valid_to) values ($1,'Wear masks in the mixer room','warning', current_date + 7) returning id",
        [w.mog])).id;
      expect(await errorOf(c, "insert into site_messages (branch_id, title, valid_from, valid_to) values ($1,'Bad',current_date, current_date - 1)", [w.mog]))
        .toMatch(/check constraint/);
      expect(await errorOf(c, "insert into site_messages (branch_id, title, valid_to) values ($1,'Other branch', current_date)", [w.thr]))
        .toMatch(/row-level security/);
      // end it early
      expect((await c.query("update site_messages set valid_to = current_date where id = $1", [id])).rowCount).toBe(1);
      expect(await errorOf(c, "delete from site_messages where id = $1", [id])).toMatch(/permission denied/);
      await as(c, w.thrClerk.id);
      expect((await c.query("select 1 from site_messages")).rowCount).toBe(0);
      await asAdmin(c);
      expect((await c.query("select 1 from audit_log where table_name = 'site_messages'")).rowCount).toBeGreaterThan(0);
    }));

  it("a lockout needs a staff number, is removed once, and can only be written through the functions", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await asAdmin(c);
      const st = (await one<{ staff_no: string }>(c, "select staff_no from staff where id = $1", [w.store.staffId])).staff_no;
      const mach = (await one<{ id: string }>(c,
        "insert into machines (branch_id, code, name, area) values ($1,'PM1','Pellet mill 1','Pelleting') returning id", [w.mog])).id;
      const other = (await one<{ id: string }>(c,
        "insert into machines (branch_id, code, name) values ($1,'MX9','Mixer') returning id", [w.thr])).id;

      await as(c, w.clerk.id);
      expect(await errorOf(c, "select start_lockout($1,'Mixer room',null,'Cleaning','high',null,$2)", [w.mog, st])).toMatch(/not allowed/);

      await as(c, w.store.id);
      expect(await errorOf(c, "insert into lockouts (branch_id, area, reason, staff_id) values ($1,'x','y',$2)", [w.mog, w.store.staffId]))
        .toMatch(/permission denied/);
      expect(await errorOf(c, "select start_lockout($1,null,null,'Cleaning','high',null,$2)", [w.mog, st])).toMatch(/which area/);
      expect(await errorOf(c, "select start_lockout($1,null,$2,'Cleaning','high',null,$3)", [w.mog, other, st])).toMatch(/machine not found/);
      expect(await errorOf(c, "select start_lockout($1,'Mixer',null,'Cleaning','high',null,'NOPE-1')", [w.mog])).toMatch(/staff number/);
      expect(await errorOf(c, "select start_lockout($1,'Mixer',null,'Cleaning','high',now() - interval '1 hour',$2)", [w.mog, st]))
        .toMatch(/later than now/);

      const id = (await one<{ id: string }>(c,
        "select start_lockout($1,null,$2,'Die change','high',now() + interval '3 hours',$3) id", [w.mog, mach, st])).id;
      expect((await one<{ area: string }>(c, "select area from lockouts where id = $1", [id])).area).toBe("Pelleting");
      expect(await errorOf(c, "update lockouts set ended_at = now() where id = $1", [id])).toMatch(/permission denied/);

      await as(c, w.thrClerk.id);
      expect(await errorOf(c, "select end_lockout($1,$2)", [id, st])).toMatch(/not allowed/);
      expect((await c.query("select 1 from lockouts")).rowCount).toBe(0);

      await as(c, w.store.id);
      await c.query("select end_lockout($1,$2)", [id, st]);
      expect(await errorOf(c, "select end_lockout($1,$2)", [id, st])).toMatch(/already removed/);
      const row = await one<{ ended: boolean; by: string }>(c, "select ended_at is not null ended, ended_staff_id by from lockouts where id = $1", [id]);
      expect(row).toEqual({ ended: true, by: w.store.staffId });
    }));
});
