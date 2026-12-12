import { describe, expect, it } from "vitest";
import { as, asAdmin, asService, errorOf, inTx, one } from "./helpers";
import { makeWorld, user } from "./world";

describe("supplier delivery notices and delivery faults", () => {
  it("a supplier announces, the gate receives it from the notice, nobody else can write", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      const gate = await user(c, { role: "gate_clerk", branch: w.ngo, name: "Gate NGO" });
      await asAdmin(c);
      const maize = (await one<{ id: string }>(c, "insert into materials (name, kind, bag_kg) values ('White maize','grain',90) returning id")).id;
      const sup = (await one<{ id: string }>(c, "insert into suppliers (branch_id, name, kind) values ($1,'Kiprono','farmer_group') returning id", [w.ngo])).id;

      await as(c, gate.id);
      expect(await errorOf(c, "select supplier_announce($1,$2,500,null,'KDA 1','',current_date,'')", [sup, maize])).toMatch(/permission denied/);
      expect(await errorOf(c, "insert into supplier_notices (branch_id, supplier_id, material_id, bags) values ($1,$2,$3,5)", [w.ngo, sup, maize]))
        .toMatch(/row-level security|permission/);

      await asService(c);
      expect(await errorOf(c, "select supplier_announce($1,$2,null,null,null,null,null,null)", [sup, maize])).toMatch(/bags or kg/);
      const nid = (await one<{ id: string }>(c, "select supplier_announce($1,$2,500,null,'KDA 123X','0712',current_date,'') id", [sup, maize])).id;

      await as(c, w.owner.id); // owner of MOG and NGO sees it; a MOG clerk does not
      await as(c, w.clerk.id);
      expect((await one<{ n: number }>(c, "select count(*)::int n from supplier_notices")).n).toBe(0);

      await as(c, gate.id);
      expect((await one<{ n: number }>(c, "select count(*)::int n from supplier_notices where status = 'announced'")).n).toBe(1);
      const del = (await one<{ id: string }>(c,
        "insert into deliveries (branch_id, supplier_id, material_id, gross_kg, tare_kg, bag_count) values ($1,$2,$3,60000,15000,498) returning id",
        [w.ngo, sup, maize])).id;
      await c.query("select close_notice($1,$2,'received')", [nid, del]);
      const n = await one<{ status: string; delivery_id: string }>(c, "select status, delivery_id from supplier_notices where id = $1", [nid]);
      expect(n).toEqual({ status: "received", delivery_id: del });
      expect(await errorOf(c, "select close_notice($1,null,'cancelled')", [nid])).toMatch(/already closed/);
    }));

  it("a count difference can be filed as a delivery fault", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.store.id);
      const id = (await one<{ id: string }>(c,
        "select report_issue($1,'delivery',null,'Receipt REC-1 truck KDA 1','sent 250, counted 248','Counted by EMP-1','medium',false) id", [w.mog])).id;
      expect((await one<{ category: string }>(c, "select category from fault_reports where id = $1", [id])).category).toBe("delivery");
    }));

  it("the logbook takes the new departments and the owner reads every branch", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.owner.id);
      await c.query("select add_log($1,'service','Generator serviced',null)", [w.mog]);
      await c.query("select add_log($1,'machines','Pellet mill 2 die changed','night')", [w.ngo]);
      expect(await errorOf(c, "select add_log($1,'nonsense','x',null)", [w.mog])).toMatch(/check/);
      expect((await one<{ n: number }>(c, "select count(*)::int n from log_entries where body in ('Generator serviced','Pellet mill 2 die changed')")).n).toBe(2);
      await as(c, w.clerk.id);
      expect((await one<{ n: number }>(c, "select count(*)::int n from log_entries where body = 'Pellet mill 2 die changed'")).n).toBe(0);
    }));
});
