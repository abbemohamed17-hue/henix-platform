import { describe, expect, it } from "vitest";
import { as, asAdmin, asService, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive } from "./world";

describe("routines, departments, shop everywhere", () => {
  it("staff tick a routine once a day with their staff number; a problem goes to the logbook", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await asAdmin(c);
      const st = (await one<{ staff_no: string }>(c, "select staff_no from staff where id = $1", [w.clerk.staffId])).staff_no;
      await as(c, w.clerk.id);
      expect(await errorOf(c, "insert into routine_tasks (branch_id, department, title) values ($1,'safety','Fire check')", [w.mog]))
        .toMatch(/row-level security/);
      await as(c, w.store.id);
      const t = (await one<{ id: string }>(c,
        "insert into routine_tasks (branch_id, department, title) values ($1,'safety','Check fire extinguishers') returning id", [w.mog])).id;
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select tick_routine($1,$2,null,true)", [t, st])).toMatch(/what the problem is/);
      expect(await errorOf(c, "select tick_routine($1,'NOPE-999')", [t])).toMatch(/staff number/);
      await c.query("select tick_routine($1,$2,'one is empty',true)", [t, st]);
      expect(await errorOf(c, "select tick_routine($1,$2)", [t, st])).toMatch(/already done/);
      expect((await one<{ category: string }>(c, "select category from log_entries where body like 'Routine%'")).category).toBe("safety");
      expect((await c.query("update routine_checks set note = 'x'")).rowCount).toBe(0);
      await as(c, w.thrClerk.id);
      expect(await errorOf(c, "select tick_routine($1,$2)", [t, st])).toMatch(/not allowed|not found/);
    }));

  it("the web shop opens for every active branch with editable texts, service role only", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await asAdmin(c);
      await c.query("update branches set is_active = true, shop_title = 'Ngong feeds' where id = $1", [w.ngo]);
      expect((await one<{ hr: boolean }>(c, "select hr_enabled hr from branches where id = $1", [w.ngo])).hr).toBe(true);
      await asService(c);
      const s = (await one<{ s: { code: string; title: string } }>(c, "select public_shop('ngo') s")).s;
      expect(s).toMatchObject({ code: "NGO", title: "Ngong feeds" });
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select public_shop('mog')")).toMatch(/permission/);
    }));
});

describe("own delivery vehicles", () => {
  it("plan a run, start it, close stops with proof; the run finishes by itself", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await as(c, w.clerk.id);
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm A', '+252615555555') as id", [w.mog])).id;
      const ord = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb) id",
        [w.mog, cust, JSON.stringify([{ product_id: w.dairy, bags: 4 }])])).id;
      await c.query("select confirm_order($1)", [ord]);
      await c.query("select post_dispatch($1, null, null, null)", [ord]);
      const dsp = (await one<{ id: string }>(c, "select id from dispatches where order_id = $1", [ord])).id;

      expect(await errorOf(c, "insert into vehicles (branch_id, plate) values ($1,'KDA 1')", [w.mog])).toMatch(/row-level security/);
      await as(c, w.store.id);
      const veh = (await one<{ id: string }>(c, "insert into vehicles (branch_id, plate, name) values ($1,'KDA 100X','Isuzu') returning id", [w.mog])).id;
      await as(c, w.clerk.id);
      const run = (await one<{ id: string }>(c, "select plan_delivery_run($1, null, $2::uuid[]) id", [veh, [dsp]])).id;
      expect(await errorOf(c, "select plan_delivery_run($1, null, $2::uuid[])", [veh, [dsp]])).toMatch(/already on a run/);
      const stop = (await one<{ id: string }>(c, "select id from delivery_stops where run_id = $1", [run])).id;
      expect(await errorOf(c, "select close_delivery_stop($1, true, 'Ali')", [stop])).toMatch(/start the run/);
      await c.query("select start_delivery_run($1)", [run]);
      expect(await errorOf(c, "select close_delivery_stop($1, true, '')", [stop])).toMatch(/who received/);
      await c.query("select close_delivery_stop($1, true, 'Ali Farm')", [stop]);
      const r = await one<{ status: string; number: string }>(c, "select status, number from delivery_runs where id = $1", [run]);
      expect(r.status).toBe("done");
      expect(r.number).toMatch(/^DR-MOG-/);
      expect((await one<{ p: string }>(c, "select vehicle_plate p from dispatches where id = $1", [dsp])).p).toBe("KDA 100X");
      await as(c, w.thrClerk.id);
      expect((await one<{ n: number }>(c, "select count(*)::int n from delivery_runs")).n).toBe(0);
    }));
});

describe("hardening 0032", () => {
  it("anonymous visitors read no view at all", () =>
    inTx(async (c) => {
      const v = await c.query(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'v' and has_table_privilege('anon', c.oid, 'select')`);
      expect(v.rows).toEqual([]);
    }));
});
