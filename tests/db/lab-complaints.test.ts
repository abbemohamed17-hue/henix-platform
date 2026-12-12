import { describe, expect, it } from "vitest";
import { all, as, asAdmin, asService, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive, user, type World } from "./world";
import type pg from "pg";

const lines = (...l: [string, number][]) => JSON.stringify(l.map(([product_id, bags]) => ({ product_id, bags })));

async function lotsOf(c: pg.PoolClient, w: World, product: string) {
  await asAdmin(c);
  return all<{ lot_id: string; lot_no: string; bags: number }>(c,
    "select lot_id, lot_no, bags from stock_by_lot where branch_id = $1 and product_id = $2 order by received_on, lot_no", [w.mog, product]);
}

async function setLimits(c: pg.PoolClient, w: World) {
  await as(c, w.owner.id);
  await c.query("select set_quality_limits('product', $1, 13, 10, 16)", [w.dairy]);
}

const failLot = async (c: pg.PoolClient, w: World, lot: string) => {
  await as(c, w.store.id);
  return one<{ r: { passed: boolean; failures: string[]; hold_id: string | null } }>(c,
    "select record_lab_result($1, null, current_date, 'KEBS', 15, 14.5, 25, null, null, null, null) r", [lot]);
};

async function customerWithLot(c: pg.PoolClient, w: World, name: string, phone: string, bags: number) {
  await as(c, w.clerk.id);
  const cust = (await one<{ id: string }>(c, "select create_customer($1, $2, $3) as id", [w.mog, name, phone])).id;
  const ord = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb) id", [w.mog, cust, lines([w.dairy, bags])])).id;
  await c.query("select confirm_order($1)", [ord]);
  await c.query("select post_dispatch($1)", [ord]);
  return { cust, ord };
}

describe("lab results and holds (C2)", () => {
  it("a result outside a limit puts the lot on hold; the hold blocks dispatch and counter sale until released", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      const [oldLot, newLot] = await lotsOf(c, w, w.dairy);
      await setLimits(c, w);

      // a passing test changes nothing
      await as(c, w.store.id);
      const ok = (await one<{ r: { passed: boolean; hold_id: null } }>(c,
        "select record_lab_result($1, null, null, null, 18, 12, 4, null, null, null, null) r", [newLot.lot_id])).r;
      expect(ok.passed).toBe(true);
      expect(ok.hold_id).toBeNull();

      const bad = (await failLot(c, w, oldLot.lot_id)).r;
      expect(bad.passed).toBe(false);
      expect(bad.failures).toHaveLength(3);
      expect(bad.hold_id).not.toBeNull();

      // the held bags are not available
      await as(c, w.clerk.id);
      const sa = await one<{ available_bags: number; held_bags: number }>(c,
        "select available_bags, held_bags from stock_available where branch_id=$1 and product_id=$2", [w.mog, w.dairy]);
      expect(sa).toEqual({ available_bags: 10, held_bags: 10 });

      // counter sale: oldest lot is skipped, newer lot used
      await c.query("select post_counter_sale($1, $2::jsonb)", [w.mog, lines([w.dairy, 4])]);
      expect((await lotsOf(c, w, w.dairy)).map((l) => l.bags)).toEqual([10, 6]);
      // more than the free bags: refused
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select post_counter_sale($1, $2::jsonb)", [w.mog, lines([w.dairy, 8])])).toMatch(/not enough stock/);

      // dispatch: the held lot is never proposed, and naming it by hand is refused by the database
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm A', '+252615555555') as id", [w.mog])).id;
      const ord = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb) id", [w.mog, cust, lines([w.dairy, 3])])).id;
      await c.query("select confirm_order($1)", [ord]);
      const prop = await all<{ lot_id: string }>(c, "select lot_id from propose_lots($1)", [ord]);
      expect(prop.map((p) => p.lot_id)).toEqual([newLot.lot_id]);
      const ol = (await one<{ id: string }>(c, "select id from order_lines where order_id=$1", [ord])).id;
      expect(await errorOf(c, "select post_dispatch($1, null, null, null, $2::jsonb)",
        [ord, JSON.stringify([{ order_line_id: ol, lot_id: oldLot.lot_id, bags: 3 }])])).toMatch(/on hold/);

      // a clerk may not release; the storekeeper releases with a reason
      expect(await errorOf(c, "select decide_hold($1, 'release', 'retested fine')", [bad.hold_id])).toMatch(/not allowed/);
      await as(c, w.store.id);
      expect(await errorOf(c, "select decide_hold($1, 'release', '')", [bad.hold_id])).toMatch(/reason/);
      await c.query("select decide_hold($1, 'release', 'Retest at KEBS within limits')", [bad.hold_id]);
      expect(await errorOf(c, "select decide_hold($1, 'reject', 'changed my mind')", [bad.hold_id])).toMatch(/already decided/);

      await as(c, w.clerk.id);
      await c.query("select post_dispatch($1, null, null, null, $2::jsonb)",
        [ord, JSON.stringify([{ order_line_id: ol, lot_id: oldLot.lot_id, bags: 3 }])]);
      expect((await lotsOf(c, w, w.dairy)).map((l) => l.bags)).toEqual([7, 6]);

      // audited, append-only
      await asAdmin(c);
      const audit = await all<{ action: string }>(c, "select action from audit_log where table_name='qc_holds' and row_id=$1 order by at", [bad.hold_id]);
      expect(audit.map((a) => a.action).sort()).toEqual(["insert", "update"]);
      expect(await errorOf(c, "update lab_results set moisture_pct = 1")).toMatch(/append-only/);
      expect(await errorOf(c, "delete from qc_holds where id=$1", [bad.hold_id])).toMatch(/never deleted/);
    }));

  it("a rejected lot stays blocked; signed-in users cannot write lab rows directly", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 5 }]);
      const [lot] = await lotsOf(c, w, w.dairy);
      await setLimits(c, w);
      const h = (await failLot(c, w, lot.lot_id)).r.hold_id;
      await as(c, w.owner.id);
      await c.query("select decide_hold($1, 'reject', 'Aflatoxin, destroy')", [h]);
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select post_counter_sale($1, $2::jsonb)", [w.mog, lines([w.dairy, 1])])).toMatch(/not enough stock/);
      // a new failing test does not open a second hold on a rejected lot
      expect((await failLot(c, w, lot.lot_id)).r.hold_id).toBe(h);
      await as(c, w.store.id);
      expect(await errorOf(c, "insert into qc_holds (branch_id, lot_id, reason) values ($1,$2,'x')", [w.mog, lot.lot_id])).toMatch(/permission denied/);
      expect(await errorOf(c, "insert into lab_results (branch_id, lot_id, protein_pct, passed) values ($1,$2,1,true)", [w.mog, lot.lot_id])).toMatch(/permission denied/);
      // only the owner sets limits
      expect(await errorOf(c, "select set_quality_limits('product', $1, 1, 1, 1)", [w.dairy])).toMatch(/not allowed/);
    }));

  it("branch isolation: another branch cannot test, hold, release or read", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      const thrStore = await user(c, { role: "storekeeper", branch: w.thr, name: "Store THR" });
      await receive(c, w, [{ product: w.dairy, bags: 5 }]);
      const [lot] = await lotsOf(c, w, w.dairy);
      await setLimits(c, w);
      const h = (await failLot(c, w, lot.lot_id)).r.hold_id;
      await as(c, thrStore.id);
      expect(await errorOf(c, "select record_lab_result($1, null, null, null, 1, null, null, null, null, null, null)", [lot.lot_id])).toMatch(/not allowed/);
      expect(await errorOf(c, "select decide_hold($1, 'release', 'not mine')", [h])).toMatch(/not allowed/);
      expect(await errorOf(c, "select place_hold($1, null, 'not mine')", [lot.lot_id])).toMatch(/not allowed/);
      expect(await errorOf(c, "select lot_recall($1)", [lot.lot_id])).toMatch(/not allowed/);
      expect(await errorOf(c, "select lot_certificate($1)", [lot.lot_id])).toMatch(/not allowed/);
      expect(await all(c, "select * from qc_holds")).toHaveLength(0);
      expect(await all(c, "select * from lab_results")).toHaveLength(0);
      expect(await all(c, "select * from blocked_lots($1)", [w.mog])).toHaveLength(0);
      await as(c, w.thrClerk.id);
      expect(await all(c, "select * from qc_holds")).toHaveLength(0);
      // an accountant without stock/mill ticks sees nothing
      await as(c, w.acct.id);
      expect(await all(c, "select * from lab_results")).toHaveLength(0);
      await as(c, w.acctAll.id);
      expect(await all(c, "select * from lab_results")).toHaveLength(1);
    }));

  it("a raw delivery outside the material limit is flagged on hold in the raw store", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      const gate = await user(c, { role: "gate_clerk", branch: w.ngo, name: "Gate" });
      await asAdmin(c);
      await c.query("update branches set is_active = true where id = $1", [w.ngo]);
      const maize = (await one<{ id: string }>(c, "insert into materials (name, kind) values ('Maize','grain') returning id")).id;
      const sup = (await one<{ id: string }>(c, "insert into suppliers (branch_id, name) values ($1,'Farmer') returning id", [w.ngo])).id;
      await as(c, w.owner.id);
      await c.query("select set_quality_limits('material', $1, 13.5, 10, null)", [maize]);
      await as(c, gate.id);
      const d = (await one<{ id: string }>(c, "insert into deliveries (branch_id, supplier_id, material_id, gross_kg, tare_kg) values ($1,$2,$3,5000,1000) returning id", [w.ngo, sup, maize])).id;
      const r = (await one<{ r: { passed: boolean; hold_id: string } }>(c,
        "select record_lab_result(null, $1, null, null, null, 12, 22, null, null, null, null) r", [d])).r;
      expect(r.passed).toBe(false);
      const hold = await one<{ status: string; reason: string }>(c, "select status, reason from qc_holds where delivery_id=$1", [d]);
      expect(hold.status).toBe("on_hold");
      expect(hold.reason).toMatch(/aflatoxin 22/);
      // the gate cannot release
      expect(await errorOf(c, "select decide_hold($1, 'release', 'fine')", [r.hold_id])).toMatch(/not allowed/);
    }));
});

describe("complaints and recall (C3)", () => {
  it("recall lists only the customers who received that lot", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      const [l1, l2] = await lotsOf(c, w, w.dairy);
      const a = await customerWithLot(c, w, "Farm A", "+252611111111", 6);   // lot 1
      const b = await customerWithLot(c, w, "Farm B", "+252622222222", 6);   // 4 from lot 1, 2 from lot 2
      const z = await customerWithLot(c, w, "Farm C", "+252633333333", 3);   // lot 2 only
      await as(c, w.store.id);
      const r1 = await all<{ name: string; bags: number; phone: string }>(c, "select name, bags, phone from lot_recall($1) order by name", [l1.lot_id]);
      expect(r1).toEqual([{ name: "Farm A", bags: 6, phone: "+252611111111" }, { name: "Farm B", bags: 4, phone: "+252622222222" }]);
      const r2 = await all<{ customer_id: string }>(c, "select customer_id from lot_recall($1) order by name", [l2.lot_id]);
      expect(r2.map((r) => r.customer_id)).toEqual([b.cust, z.cust]);
      expect(a.cust).toBeTruthy();
    }));

  it("a complaint links only a lot the customer received; status moves to closed with a note", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 5 }]);
      await receive(c, w, [{ product: w.dairy, bags: 5 }]);
      const [l1, l2] = await lotsOf(c, w, w.dairy);
      const a = await customerWithLot(c, w, "Farm A", "+252611111111", 5);
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select create_complaint($1, null, $2, 'quality', 'Mouldy bags')", [a.cust, l2.lot_id])).toMatch(/did not receive/);
      const id = (await one<{ id: string }>(c, "select create_complaint($1, null, $2, 'quality', 'Mouldy bags') id", [a.cust, l1.lot_id])).id;
      const row = await one<{ product_id: string; status: string }>(c, "select product_id, status from complaints where id=$1", [id]);
      expect(row).toEqual({ product_id: w.dairy, status: "open" });
      await c.query("select set_complaint_status($1, 'investigating', null)", [id]);
      expect(await errorOf(c, "select set_complaint_status($1, 'closed', '')", [id])).toMatch(/solved/);
      await c.query("select set_complaint_status($1, 'closed', 'Replaced 2 bags')", [id]);
      await as(c, w.thrClerk.id);
      expect(await all(c, "select * from complaints")).toHaveLength(0);
      expect(await errorOf(c, "select set_complaint_status($1, 'open', null)", [id])).toMatch(/not allowed/);
      expect(await errorOf(c, "select create_complaint($1, $2, null, 'other', 'hello there')", [a.cust, w.dairy])).toMatch(/not allowed/);
      expect(await errorOf(c, "insert into complaints (branch_id, customer_id, product_id, kind, note) values ($1,$2,$3,'other','x')", [w.thr, a.cust, w.dairy])).toMatch(/permission denied/);
    }));
});

describe("certificate of analysis and the customer page (C4)", () => {
  it("staff see values vs limits; a customer sees the certificate only for lots they received", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 5 }]);
      await receive(c, w, [{ product: w.dairy, bags: 5 }]);
      const [l1, l2] = await lotsOf(c, w, w.dairy);
      await setLimits(c, w);
      await as(c, w.store.id);
      await c.query("select record_lab_result($1, null, null, 'KEBS', 18.5, 11, 3, 4, 7, 8, null)", [l1.lot_id]);
      const cert = (await one<{ j: { pass: boolean; result: { protein_pct: string }; limits: { min_protein_pct: string }; lot_no: string } }>(c,
        "select lot_certificate($1) j", [l1.lot_id])).j;
      expect(cert.pass).toBe(true);
      expect(Number(cert.result.protein_pct)).toBe(18.5);
      expect(Number(cert.limits.min_protein_pct)).toBe(16);
      // no test yet: pass is unknown
      expect((await one<{ j: { pass: null } }>(c, "select lot_certificate($1) j", [l2.lot_id])).j.pass).toBeNull();

      const a = await customerWithLot(c, w, "Farm A", "+252611111111", 5); // receives lot 1
      const b = await customerWithLot(c, w, "Farm B", "+252622222222", 5); // receives lot 2
      await as(c, w.clerk.id);
      const tokA = (await one<{ t: string }>(c, "select make_customer_page($1) t", [a.cust])).t;
      const tokB = (await one<{ t: string }>(c, "select make_customer_page($1) t", [b.cust])).t;

      await asService(c);
      const lotsA = (await one<{ j: { lot_id: string }[] }>(c, "select public_customer_lots($1) j", [tokA])).j;
      expect(lotsA.map((x) => x.lot_id)).toEqual([l1.lot_id]);
      expect((await one<{ j: unknown }>(c, "select public_lot_certificate($1, $2) j", [tokA, l1.lot_id])).j).not.toBeNull();
      expect((await one<{ j: unknown }>(c, "select public_lot_certificate($1, $2) j", [tokA, l2.lot_id])).j).toBeNull();
      expect((await one<{ j: unknown }>(c, "select public_lot_certificate($1, $2) j", [tokB, l1.lot_id])).j).toBeNull();
      expect((await one<{ j: unknown }>(c, "select public_lot_certificate($1, $2) j", ["x".repeat(50), l1.lot_id])).j).toBeNull();

      // complaint from the page: only own lots, rate limited per customer
      expect(await errorOf(c, "select public_customer_complaint($1, $2, 'quality', 'bad smell')", [tokA, l2.lot_id])).toMatch(/you received/);
      for (let i = 0; i < 5; i++) await c.query("select public_customer_complaint($1, $2, 'damaged_bag', 'torn bags')", [tokA, l1.lot_id]);
      expect(await errorOf(c, "select public_customer_complaint($1, $2, 'damaged_bag', 'torn bags')", [tokA, l1.lot_id])).toMatch(/too many/);
      await asAdmin(c);
      expect(Number((await one<{ n: string }>(c, "select count(*) n from complaints where source='customer'")).n)).toBe(5);

      // signed-in and anonymous users cannot call the page functions
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select public_lot_certificate($1, $2)", [tokA, l1.lot_id])).toMatch(/permission denied/);
      await as(c, null);
      expect(await errorOf(c, "select public_customer_lots($1)", [tokA])).toMatch(/permission denied/);
    }));
});
