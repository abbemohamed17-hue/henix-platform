import { describe, expect, it } from "vitest";
import { as, asAdmin, errorOf, getPool, inTx, one } from "./helpers";
import { makeWorld, user } from "./world";
import type pg from "pg";

async function mill(c: pg.PoolClient) {
  const w = await makeWorld(c);
  const gate = await user(c, { role: "gate_clerk", branch: w.ngo, name: "Gate NGO" });
  const op = await user(c, { role: "production_operator", branch: w.ngo, name: "Operator NGO" });
  const millAcct = await user(c, { role: "accountant", branch: w.ngo, name: "Mill accountant", perms: ["mill"] });
  const maize = (await one<{ id: string }>(c, "insert into materials (name, kind, bag_kg) values ('White maize','grain',90) returning id")).id;
  const soya = (await one<{ id: string }>(c, "insert into materials (name, kind) values ('Soya cake','protein') returning id")).id;
  const farmer = (await one<{ id: string }>(c,
    "insert into suppliers (branch_id, name, kind, location) values ($1,'Kiprono Farmers','farmer_group','Eldoret') returning id", [w.ngo])).id;
  const trader = (await one<{ id: string }>(c,
    "insert into suppliers (branch_id, name, kind) values ($1,'Unga Traders','trader') returning id", [w.ngo])).id;
  return { ...w, gate, op, millAcct, maize, soya, farmer, trader };
}
type M = Awaited<ReturnType<typeof mill>>;

async function deliver(c: pg.PoolClient, m: M, supplier: string, material: string, gross: number, tare: number, price: number, day = "2026-12-01") {
  await as(c, m.gate.id);
  const id = (await one<{ id: string }>(c,
    "insert into deliveries (branch_id, supplier_id, material_id, gross_kg, tare_kg, moisture_pct, received_on) values ($1,$2,$3,$4,$5,12.5,$6) returning id",
    [m.ngo, supplier, material, gross, tare, day])).id;
  await as(c, m.owner.id);
  await c.query("select accept_delivery($1, $2)", [id, price]);
  return id;
}

const rawKg = async (c: pg.PoolClient, m: M, material: string) => {
  await asAdmin(c);
  return Number((await one<{ kg: string }>(c,
    "select coalesce(sum(qty_kg),0) as kg from stock_moves where branch_id=$1 and material_id=$2", [m.ngo, material])).kg);
};

describe("mill intake", () => {
  it("gate records, owner accepts once, raw kg enter the ledger, decided rows are frozen", async () => {
    await inTx(async (c) => {
      const m = await mill(c);
      await as(c, m.gate.id);
      const d = (await one<{ id: string; number: string }>(c,
        "insert into deliveries (branch_id, supplier_id, material_id, gross_kg, tare_kg) values ($1,$2,$3,15000,3000) returning id, number",
        [m.ngo, m.farmer, m.maize]));
      expect(d.number).toMatch(/^GRN-NGO-\d{4}-0001$/);
      expect(await errorOf(c, "select accept_delivery($1, 4000)", [d.id])).toMatch(/not allowed/);
      expect(await errorOf(c, "update deliveries set status='accepted' where id=$1", [d.id])).toMatch(/accept or reject/);
      expect(await rawKg(c, m, m.maize)).toBe(0);

      await as(c, m.owner.id);
      await c.query("select accept_delivery($1, 4000)", [d.id]);
      await c.query("select accept_delivery($1, 4000)", [d.id]);
      expect(await rawKg(c, m, m.maize)).toBe(12000);
      await asAdmin(c);
      const row = await one<{ value_minor: string; currency: string }>(c, "select value_minor, currency from deliveries where id=$1", [d.id]);
      expect(Number(row.value_minor)).toBe(12000 * 4000);
      expect(row.currency).toBe("KES");

      await as(c, m.gate.id);
      expect(await errorOf(c, "update deliveries set gross_kg=1 where id=$1", [d.id])).toMatch(/decided/);
      await asAdmin(c);
      expect(await errorOf(c, "update stock_moves set qty_kg=1 where delivery_id=$1", [d.id])).toMatch(/append-only/);
    });
  });

  it("a rejected delivery never enters the store and needs a reason", async () => {
    await inTx(async (c) => {
      const m = await mill(c);
      await as(c, m.gate.id);
      const id = (await one<{ id: string }>(c,
        "insert into deliveries (branch_id, supplier_id, material_id, gross_kg, tare_kg) values ($1,$2,$3,5000,1000) returning id",
        [m.ngo, m.trader, m.soya])).id;
      await as(c, m.owner.id);
      expect(await errorOf(c, "select reject_delivery($1, '')", [id])).toMatch(/why/);
      await c.query("select reject_delivery($1, 'Mouldy, 19% moisture')", [id]);
      expect(await errorOf(c, "select accept_delivery($1, 5000)", [id])).toMatch(/rejected/);
      expect(await rawKg(c, m, m.soya)).toBe(0);
    });
  });

  it("supplier balance is accepted deliveries minus payments", async () => {
    await inTx(async (c) => {
      const m = await mill(c);
      await deliver(c, m, m.farmer, m.maize, 11000, 1000, 4000);
      await as(c, m.owner.id);
      const p = await one<{ id: string }>(c, "select pay_supplier($1, 15000000, 'mobile_money', 'MPESA X1') as id", [m.farmer]);
      await asAdmin(c);
      expect((await one<{ number: string }>(c, "select number from supplier_payments where id=$1", [p.id])).number).toMatch(/^SPY-NGO-/);
      await as(c, m.owner.id);
      const b = await one<{ owed_minor: string }>(c, "select owed_minor from supplier_balances where supplier_id=$1", [m.farmer]);
      expect(Number(b.owed_minor)).toBe(10000 * 4000 - 15000000);
      await as(c, m.gate.id);
      expect(await errorOf(c, "select pay_supplier($1, 100, 'cash')", [m.farmer])).toMatch(/not allowed/);
    });
  });
});

describe("mill production", () => {
  it("a batch from a recipe takes raw kg oldest delivery first and becomes one priced lot", async () => {
    await inTx(async (c) => {
      const m = await mill(c);
      const d1 = await deliver(c, m, m.farmer, m.maize, 2000, 1000, 4000, "2026-11-01");   // 1000 kg at 40.00
      await deliver(c, m, m.trader, m.maize, 6000, 1000, 5000, "2026-11-20");               // 5000 kg at 50.00
      await deliver(c, m, m.trader, m.soya, 3000, 0, 6000);                                  // 3000 kg at 60.00
      await as(c, m.owner.id);
      const r = (await one<{ id: string }>(c, "insert into recipes (branch_id, product_id) values ($1,$2) returning id", [m.ngo, m.dairy])).id;
      await c.query("insert into recipe_lines (recipe_id, branch_id, material_id, kg_per_tonne) values ($1,$2,$3,600),($1,$2,$4,400)", [r, m.ngo, m.maize, m.soya]);

      await as(c, m.op.id);
      const b = (await one<{ id: string }>(c, "select create_batch($1,$2,40,$3) as id", [m.ngo, m.dairy, r])).id; // 40 x 70 kg = 2800 kg
      const inputs = (await c.query("select material_id, qty_kg from batch_inputs where batch_id=$1 order by qty_kg desc", [b])).rows;
      expect(inputs.map((x) => x.qty_kg)).toEqual([1680, 1120]);
      await c.query("select post_batch($1)", [b]);
      await c.query("select post_batch($1)", [b]);

      expect(await rawKg(c, m, m.maize)).toBe(6000 - 1680);
      expect(await rawKg(c, m, m.soya)).toBe(3000 - 1120);
      await asAdmin(c);
      expect(Number((await one<{ kg: string }>(c, "select sum(qty_kg) as kg from stock_moves where delivery_id=$1", [d1])).kg)).toBe(0);
      const lot = await one<{ lot_no: string; bags: number; cost_per_bag_minor: string; currency: string }>(c,
        "select l.lot_no, s.bags, l.cost_per_bag_minor, l.currency from finished_lots l join stock_by_lot s on s.lot_id=l.id where l.batch_id=$1", [b]);
      expect(lot.lot_no).toMatch(/^BAT-NGO-/);
      expect(lot.bags).toBe(40);
      // 1000*4000 + 680*5000 + 1120*6000 = 14,120,000 minor / 40 bags
      expect(Number(lot.cost_per_bag_minor)).toBe(353000);
      expect(lot.currency).toBe("KES");

      await as(c, m.op.id);
      expect(await errorOf(c, "update batch_inputs set qty_kg=1 where batch_id=$1", [b])).toMatch(/posted/);
      await as(c, m.owner.id);
      expect(await errorOf(c, "update recipe_lines set kg_per_tonne=500 where recipe_id=$1", [r])).toMatch(/new version/);

      const t = await one<{ t: { batch: { number: string }; inputs: { supplier: string; kg: number }[] } }>(c, "select trace_lot($1) as t", [lot.lot_no]);
      expect(t.t.batch.number).toBe(lot.lot_no);
      expect(t.t.inputs.map((i) => `${i.supplier}:${i.kg}`).sort()).toEqual(["Kiprono Farmers:1000", "Unga Traders:1120", "Unga Traders:680"]);
    });
  });

  it("a batch cannot use raw material that is not in store", async () => {
    await inTx(async (c) => {
      const m = await mill(c);
      await deliver(c, m, m.farmer, m.maize, 600, 100, 4000);
      await as(c, m.op.id);
      const b = (await one<{ id: string }>(c, "select create_batch($1,$2,10) as id", [m.ngo, m.layers])).id;
      await c.query("insert into batch_inputs (batch_id, branch_id, material_id, qty_kg) values ($1,$2,$3,501)", [b, m.ngo, m.maize]);
      expect(await errorOf(c, "select post_batch($1)", [b])).toMatch(/not enough White maize/);
      expect(await rawKg(c, m, m.maize)).toBe(500);
    });
  });
});

describe("mill access", () => {
  it("sales staff and accountants without the mill tick see nothing of the mill", async () => {
    await inTx(async (c) => {
      const m = await mill(c);
      await deliver(c, m, m.farmer, m.maize, 2000, 1000, 4000);
      for (const u of [m.clerk.id, m.store.id, m.acctAll.id, m.thrClerk.id]) {
        await as(c, u);
        for (const t of ["suppliers", "deliveries", "supplier_payments", "supplier_balances", "raw_by_delivery"]) {
          expect((await c.query(`select 1 from ${t}`)).rowCount, `${t}`).toBe(0);
        }
        expect(await errorOf(c, "insert into deliveries (branch_id, supplier_id, material_id, gross_kg) values ($1,$2,$3,100)", [m.ngo, m.farmer, m.maize])).toMatch(/row-level security/);
      }
      await as(c, m.millAcct.id);
      expect((await c.query("select 1 from supplier_balances")).rowCount).toBe(2);
      expect(await errorOf(c, "insert into suppliers (branch_id, name) values ($1,'x')", [m.ngo])).toMatch(/row-level security/);
      await as(c, m.op.id);
      expect((await c.query("select 1 from supplier_payments")).rowCount).toBe(0);
      expect(await errorOf(c, "select accept_delivery(id, 1) from deliveries limit 1")).toMatch(/not allowed/);
      await as(c, null);
      expect(await errorOf(c, "select 1 from suppliers")).toMatch(/permission denied/);
    });
  });
});

describe("truck from Ngong to Mogadishu", () => {
  it("bags leave Ngong oldest lot first, Mogadishu gets a draft receipt to post, and the bag traces back to the farmer", async () => {
    await inTx(async (c) => {
      const m = await mill(c);
      await asAdmin(c);
      await c.query("update branches set is_active = true where id = $1", [m.ngo]);
      await deliver(c, m, m.farmer, m.maize, 6000, 1000, 4000);
      await asAdmin(c);
      const ngoStore = await user(c, { role: "storekeeper", branch: m.ngo, name: "Store NGO" });
      const batch = async (bags: number, day: string) => {
        await as(c, m.op.id);
        const b = (await one<{ id: string }>(c, "select create_batch($1,$2,$3,null,$4) as id", [m.ngo, m.dairy, bags, day])).id;
        await c.query("insert into batch_inputs (batch_id, branch_id, material_id, qty_kg) values ($1,$2,$3,$4)", [b, m.ngo, m.maize, bags * 70]);
        await c.query("select post_batch($1)", [b]);
        await asAdmin(c);
        return (await one<{ lot_no: string; cost: string }>(c, "select lot_no, cost_per_bag_minor as cost from finished_lots where batch_id=$1", [b]));
      };
      const old = await batch(30, "2026-12-01");
      const young = await batch(30, "2026-12-03");

      await as(c, m.clerk.id);
      const lines = JSON.stringify([{ product_id: m.dairy, bags: 40 }]);
      expect(await errorOf(c, "select ship_to_branch($1,$2,'KDC 1','Sam',null,null,130,$3)", [m.ngo, m.mog, lines])).toMatch(/not allowed/);
      await as(c, ngoStore.id);
      expect(await errorOf(c, "select ship_to_branch($1,$2,'KDC 1','Sam',null,null,null,$3)", [m.ngo, m.mog, lines])).toMatch(/exchange rate/);
      expect(await errorOf(c, "select ship_to_branch($1,$2,'KDC 1','Sam',null,null,130,$3)", [m.ngo, m.mog, JSON.stringify([{ product_id: m.dairy, bags: 61 }])])).toMatch(/not enough stock/);
      const ship = (await one<{ id: string }>(c, "select ship_to_branch($1,$2,'KDC 1','Sam','+254700','WB-9',130,$3) as id", [m.ngo, m.mog, lines])).id;

      await asAdmin(c);
      const left = (await c.query("select l.lot_no, s.bags from stock_by_lot s join finished_lots l on l.id=s.lot_id where l.branch_id=$1 order by l.received_on", [m.ngo])).rows;
      expect(left.map((r) => [r.lot_no, r.bags])).toEqual([[old.lot_no, 0], [young.lot_no, 20]]);
      const sh = await one<{ number: string; receipt_id: string }>(c, "select number, receipt_id from shipments where id=$1", [ship]);
      expect(sh.number).toMatch(/^LS-NGO-/);
      expect(await errorOf(c, "update shipments set truck_plate='x' where id=$1", [ship])).toMatch(/append-only/);

      const rl = (await c.query("select batch_no, bags_expected, cost_per_bag_minor, currency from receipt_lines where receipt_id=$1 order by batch_no", [sh.receipt_id])).rows;
      expect(rl.map((r) => [r.batch_no, r.bags_expected, r.currency])).toEqual([[old.lot_no, 30, "USD"], [young.lot_no, 10, "USD"]]);
      expect(Number(rl[0].cost_per_bag_minor)).toBe(Math.round(Number(old.cost) / 130));
      const rec = await one<{ status: string; source: string; from_branch_id: string }>(c, "select status, source, from_branch_id from receipts where id=$1", [sh.receipt_id]);
      expect(rec).toEqual({ status: "draft", source: "transfer", from_branch_id: m.ngo });

      await as(c, m.store.id);
      await c.query("update receipt_lines set bags_received = bags_expected where receipt_id=$1", [sh.receipt_id]);
      await c.query("select post_receipt($1)", [sh.receipt_id]);
      const mogLot = await one<{ lot_no: string }>(c, "select lot_no from finished_lots where branch_id=$1 and batch_no=$2", [m.mog, old.lot_no]);
      await as(c, m.owner.id);
      const t = await one<{ t: { lot: { branch: string }; batch: { number: string }; inputs: { supplier: string }[] } }>(c, "select trace_lot($1) as t", [mogLot.lot_no]);
      expect(t.t.lot.branch).toBe("MOG");
      expect(t.t.batch.number).toBe(old.lot_no);
      expect(t.t.inputs[0].supplier).toBe("Kiprono Farmers");
    });
  });
});

describe("post_batch under concurrency", () => {
  it("three batches of 7,000 kg on 16,000 kg posted at the same moment: exactly two succeed, nothing goes negative", async () => {
    const pool = getPool();
    const admin = await pool.connect();
    const code = "Z" + String.fromCharCode(65 + Math.floor(Math.random() * 26)) + String.fromCharCode(65 + Math.floor(Math.random() * 26));
    const ids: Record<string, string> = {};
    const clients: pg.PoolClient[] = [];
    try {
      ids.branch = (await one<{ id: string }>(admin, "insert into branches (code, name, kind, currency) values ($1,'Concurrency mill','mill','KES') returning id", [code])).id;
      const owner = await user(admin, { role: "owner", branch: null, name: "Conc owner", staffBranch: ids.branch });
      ids.owner = owner.id; ids.staff = owner.staffId!;
      ids.maize = (await one<{ id: string }>(admin, "insert into materials (name, kind) values ('Conc maize','grain') returning id")).id;
      ids.product = (await one<{ id: string }>(admin, "insert into products (name, import_name, bag_size_kg) values ('Conc feed 70kg','Conc feed',70) returning id")).id;
      const supplier = (await one<{ id: string }>(admin, "insert into suppliers (branch_id, name, kind) values ($1,'Conc trader','trader') returning id", [ids.branch])).id;
      const del = (await one<{ id: string }>(admin,
        "insert into deliveries (branch_id, supplier_id, material_id, gross_kg, tare_kg) values ($1,$2,$3,16000,0) returning id", [ids.branch, supplier, ids.maize])).id;
      await admin.query("begin");
      await as(admin, ids.owner);
      await admin.query("select accept_delivery($1, 4000)", [del]);
      const batches: string[] = [];
      for (let i = 0; i < 3; i++) {
        const b = (await one<{ id: string }>(admin, "select create_batch($1,$2,100,null) as id", [ids.branch, ids.product])).id; // 100 bags
        await asAdmin(admin);
        await admin.query("insert into batch_inputs (batch_id, branch_id, material_id, qty_kg) values ($1,$2,$3,7000)", [b, ids.branch, ids.maize]);
        await as(admin, ids.owner);
        batches.push(b);
      }
      await admin.query("commit");

      for (let i = 0; i < 3; i++) {
        const c = await pool.connect();
        clients.push(c);
      }
      // every client opens its transaction first, then all three post together
      for (const c of clients) { await c.query("begin"); await as(c, ids.owner); }
      const results = await Promise.allSettled(clients.map(async (c, i) => {
        try { await c.query("select post_batch($1)", [batches[i]]); await c.query("commit"); }
        catch (e) { await c.query("rollback"); throw e; }
      }));
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
      const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
      expect(String(failed[0].reason)).toMatch(/not enough Conc maize/);
      await asAdmin(admin);
      const left = await one<{ kg: string }>(admin, "select coalesce(sum(qty_kg),0) as kg from stock_moves where delivery_id=$1", [del]);
      expect(Number(left.kg)).toBe(2000);
      const neg = await one<{ n: string }>(admin, "select count(*) as n from raw_by_delivery where branch_id=$1 and kg_left < 0", [ids.branch]);
      expect(Number(neg.n)).toBe(0);
    } finally {
      for (const c of clients) { await c.query("rollback").catch(() => {}); c.release(); }
      // committed fixture: remove it (replica role skips the append-only and FK triggers)
      await admin.query("rollback").catch(() => {});
      await asAdmin(admin);
      await admin.query("set session_replication_role = replica");
      if (ids.branch) {
        const tabs = await admin.query("select table_name from information_schema.columns where table_schema='public' and column_name='branch_id' and table_name in (select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE')");
        for (const t of tabs.rows) await admin.query(`delete from public."${t.table_name}" where branch_id=$1`, [ids.branch]);
        await admin.query("delete from public.branches where id=$1", [ids.branch]);
      }
      if (ids.owner) await admin.query("delete from profiles where id=$1", [ids.owner]);
      if (ids.staff) await admin.query("delete from staff where id=$1", [ids.staff]);
      if (ids.owner) await admin.query("delete from auth.users where id=$1", [ids.owner]);
      if (ids.maize) await admin.query("delete from materials where id=$1", [ids.maize]);
      if (ids.product) await admin.query("delete from products where id=$1", [ids.product]);
      await admin.query("set session_replication_role = origin");
      admin.release();
    }
  });
});
