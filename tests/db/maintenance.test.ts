import { describe, expect, it } from "vitest";
import type pg from "pg";
import { all, as, asAdmin, errorOf, inTx, one } from "./helpers";
import { makeWorld, user } from "./world";

async function mill(c: pg.PoolClient) {
  const w = await makeWorld(c);
  await asAdmin(c);
  const op = await user(c, { role: "production_operator", branch: w.ngo, name: "Operator NGO" });
  const gate = await user(c, { role: "gate_clerk", branch: w.ngo, name: "Gate NGO" });
  const millAcct = await user(c, { role: "accountant", branch: w.ngo, name: "Mill accountant", perms: ["mill"] });
  const pm = (await one<{ id: string }>(c,
    "insert into machines (branch_id, code, name, area, service_every_days) values ($1,'PM-1','Pellet mill 1','Pelleting',30) returning id", [w.ngo])).id;
  return { ...w, op, gate, millAcct, pm };
}

describe("maintenance", () => {
  it("a fault that stops the machine opens downtime; closing the work order ends both", async () => {
    await inTx(async (c) => {
      const m = await mill(c);
      await as(c, m.gate.id);
      const f = (await one<{ id: string }>(c, "select report_fault($1,'Die is cracked','high',true) as id", [m.pm])).id;
      expect((await one<{ number: string }>(c, "select number from fault_reports where id=$1", [f])).number).toMatch(/^FLT-NGO-\d{4}-0001$/);
      expect((await one<{ status: string }>(c, "select status from machine_status where id=$1", [m.pm])).status).toBe("down");
      // gate clerk can report but not plan the work
      expect(await errorOf(c, "select create_work_order($1,'repair','Change die',$2)", [m.pm, f])).toMatch(/not allowed/);
      await as(c, m.op.id);
      const wo = (await one<{ id: string }>(c, "select create_work_order($1,'repair','Change die',$2) as id", [m.pm, f])).id;
      expect((await one<{ status: string }>(c, "select status from fault_reports where id=$1", [f])).status).toBe("in_work");
      await c.query("select close_work_order($1, 3.5, 1250000, 'New die fitted')", [wo]);
      const s = await one<{ status: string; open_faults: string }>(c, "select status, open_faults from machine_status where id=$1", [m.pm]);
      expect(s.status).toBe("running");
      expect(Number(s.open_faults)).toBe(0);
      expect((await one<{ currency: string }>(c, "select currency from work_orders where id=$1", [wo])).currency).toBe("KES");
      expect(await errorOf(c, "select close_work_order($1)", [wo])).toMatch(/already closed/);
      expect(await errorOf(c, "update work_orders set status='open' where id=$1", [wo])).toMatch(/permission denied/);
    });
  });

  it("a service work order moves the next service date", async () => {
    await inTx(async (c) => {
      const m = await mill(c);
      await as(c, m.op.id);
      const wo = (await one<{ id: string }>(c, "select create_work_order($1,'service','Monthly service') as id", [m.pm])).id;
      await c.query("select close_work_order($1)", [wo]);
      const r = await one<{ ok: boolean }>(c, "select last_service_on = current_date and next_service_on = current_date + 30 as ok from machines where id=$1", [m.pm]);
      expect(r.ok).toBe(true);
    });
  });

  it("other branches and the sales branch cannot see or touch the mill's machines", async () => {
    await inTx(async (c) => {
      const m = await mill(c);
      await as(c, m.clerk.id);
      expect(await all(c, "select id from machines")).toHaveLength(0);
      expect(await errorOf(c, "select report_fault($1,'x')", [m.pm])).toMatch(/not allowed/);
      await as(c, m.millAcct.id);
      expect(await all(c, "select id from machines")).toHaveLength(1);
      expect(await errorOf(c, "select report_fault($1,'x')", [m.pm])).toMatch(/not allowed/);
      await as(c, m.owner.id);
      expect(await all(c, "select id from machine_status")).toHaveLength(1);
    });
  });
});
