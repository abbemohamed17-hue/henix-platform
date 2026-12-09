import { describe, expect, it } from "vitest";
import { all, as, asAdmin, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive, user } from "./world";

const staffNo = async (c: Parameters<typeof one>[0], userId: string) =>
  (await one<{ n: string }>(c, "select s.staff_no n from profiles p join staff s on s.id = p.staff_id where p.id = $1", [userId])).n;

describe("operations: waste, handlers, faults, mechanics, logbook", () => {
  it("waste takes bags from the oldest lot, records loss value, quality class and the staff number", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10, cost: 1500 }]);
      await asAdmin(c);
      const no = await staffNo(c, w.store.id);
      await as(c, w.store.id);
      const id = (await one<{ id: string }>(c, "select record_waste($1,'finished',$2,3,'torn_bag','scrap',$3,'forklift tore bags') id",
        [w.mog, w.dairy, no])).id;
      const r = await one<{ number: string; loss_minor: string; grade: string }>(c, "select number, loss_minor, grade from waste_records where id = $1", [id]);
      expect(r.number).toMatch(/^WST-MOG-\d{4}-0001$/);
      expect(Number(r.loss_minor)).toBe(4500);
      const s = await one<{ bags: number }>(c, "select bags from stock_by_product where branch_id = $1 and product_id = $2", [w.mog, w.dairy]);
      expect(s.bags).toBe(7);
      expect(await errorOf(c, "select record_waste($1,'finished',$2,99,'spill','scrap',$3)", [w.mog, w.dairy, no])).toMatch(/not enough/);
      expect(await errorOf(c, "select record_waste($1,'finished',$2,1,'spill','scrap','EMP-9999')", [w.mog, w.dairy])).toMatch(/staff number/);
      expect(await errorOf(c, "update waste_records set grade = 'grade_b' where id = $1", [id])).toMatch(/append-only|permission/);
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select record_waste($1,'finished',$2,1,'spill','scrap',$3)", [w.mog, w.dairy, no])).toMatch(/not allowed/);
    }));

  it("a dispatch keeps the staff number of who loaded it", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await asAdmin(c);
      const no = await staffNo(c, w.store.id);
      await as(c, w.clerk.id);
      const sale = (await one<{ r: { dispatch_id: string } }>(c, "select post_counter_sale($1,$2::jsonb,null,'cash') r",
        [w.mog, JSON.stringify([{ product_id: w.dairy, bags: 1 }])])).r;
      await c.query("select set_handler('dispatches', $1, $2)", [sale.dispatch_id, no]);
      expect(await errorOf(c, "select set_handler('dispatches', $1, $2)", [sale.dispatch_id, no])).toMatch(/duplicate|unique/);
      expect(await errorOf(c, "select set_handler('profiles', $1, $2)", [sale.dispatch_id, no])).toMatch(/unknown document/);
    }));

  it("anyone reports a fault on a vehicle; the owner gives it to a mechanic who closes it; the logbook is append-only", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await asAdmin(c);
      const mech = await user(c, { role: "mechanic", branch: w.mog, name: "Mechanic MOG" });
      const mechStaff = (await one<{ s: string }>(c, "select staff_id s from profiles where id = $1", [mech.id])).s;
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select report_issue($1,'vehicle',null,null,'flat tyre')", [w.mog])).toMatch(/say what is broken/);
      const f = (await one<{ id: string }>(c, "select report_issue($1,'vehicle',null,'Truck KDA 123X','Flat tyre, front left','Nail on the road') id", [w.mog])).id;
      expect(await errorOf(c, "select assign_fault($1,$2)", [f, mechStaff])).toMatch(/not allowed/);
      await as(c, w.owner.id);
      const wo = (await one<{ id: string }>(c, "select assign_fault($1,$2) id", [f, mechStaff])).id;
      await as(c, mech.id);
      expect(await all(c, "select id from work_orders where assigned_to = $1 and status = 'open'", [mechStaff])).toHaveLength(1);
      await c.query("select close_work_order($1, 1.5, null, 'new tyre')", [wo]);
      expect((await one<{ status: string }>(c, "select status from fault_reports where id = $1", [f])).status).toBe("closed");

      const log = (await one<{ id: string }>(c, "select add_log($1,'maintenance','Changed tyre on KDA 123X','day') id", [w.mog])).id;
      await as(c, w.owner.id);
      expect(await all(c, "select id from log_entries where branch_id = $1", [w.mog])).toHaveLength(1);
      expect(await errorOf(c, "delete from log_entries where id = $1", [log])).toBeTruthy();
      await as(c, w.acct.id);
      expect(await errorOf(c, "select add_log($1,'other','x')", [w.mog])).toMatch(/not allowed/);
    }));

  it("double tap: the same request key records one waste, one fault, one log entry; one job per fault; limits", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10, cost: 1500 }]);
      await asAdmin(c);
      const no = await staffNo(c, w.store.id);
      const k1 = "11111111-1111-4111-8111-111111111111", k2 = "22222222-2222-4222-8222-222222222222", k3 = "33333333-3333-4333-8333-333333333333";
      await as(c, w.store.id);
      const wsql = "select record_waste($1,'finished',$2,2,'spill','scrap',$3,null,$4) id";
      const a = (await one<{ id: string }>(c, wsql, [w.mog, w.dairy, no, k1])).id;
      const b = (await one<{ id: string }>(c, wsql, [w.mog, w.dairy, no, k1])).id;
      expect(b).toBe(a);
      expect(await all(c, "select id from waste_records where branch_id = $1", [w.mog])).toHaveLength(1);
      expect((await one<{ bags: number }>(c, "select bags from stock_by_product where branch_id = $1 and product_id = $2", [w.mog, w.dairy])).bags).toBe(8);
      expect(await errorOf(c, "select record_waste($1,'finished',$2,2000000,'spill','scrap',$3)", [w.mog, w.dairy, no])).toMatch(/too large/);

      const fsql = "select report_issue($1,'vehicle',null,'Truck','Flat tyre','nail','medium',false,$2) id";
      const f1 = (await one<{ id: string }>(c, fsql, [w.mog, k2])).id;
      expect((await one<{ id: string }>(c, fsql, [w.mog, k2])).id).toBe(f1);
      expect(await all(c, "select id from fault_reports where branch_id = $1", [w.mog])).toHaveLength(1);
      expect(await errorOf(c, "select report_issue($1,'vehicle',null,'Truck',repeat('x',501))", [w.mog])).toMatch(/too long/);

      const l1 = (await one<{ id: string }>(c, "select add_log($1,'other','Gate closed',null,$2) id", [w.mog, k3])).id;
      expect((await one<{ id: string }>(c, "select add_log($1,'other','Gate closed',null,$2) id", [w.mog, k3])).id).toBe(l1);
      expect(await all(c, "select id from log_entries where branch_id = $1", [w.mog])).toHaveLength(1);
      expect(await errorOf(c, "select add_log($1,'other',repeat('x',2001))", [w.mog])).toMatch(/too long/);

      await as(c, w.owner.id);
      await c.query("select assign_fault($1, null)", [f1]);
      expect(await errorOf(c, "select assign_fault($1, null)", [f1])).toMatch(/already has a job/);
      expect(await all(c, "select id from work_orders where fault_id = $1", [f1])).toHaveLength(1);
      await asAdmin(c);
      expect(await errorOf(c, "insert into work_orders (branch_id, fault_id, description) values ($1,$2,'again')", [w.mog, f1])).toMatch(/work_orders_one_open_per_fault|duplicate/);
    }));
});
