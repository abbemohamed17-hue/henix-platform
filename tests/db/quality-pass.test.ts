// Regression tests for the holes found in the quality and security pass (docs/quality-report.md).
// Each test reproduces the attack as the role that tried it; before migration 0035 each one succeeded.
import { describe, expect, it } from "vitest";
import type pg from "pg";
import { all, as, asAdmin, asService, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive, user, type World } from "./world";

const lines = (...l: [string, number][]) => JSON.stringify(l.map(([product_id, bags]) => ({ product_id, bags })));

async function lotOf(c: pg.PoolClient, w: World, product: string) {
  await asAdmin(c);
  return (await one<{ id: string }>(c, "select id from finished_lots where branch_id = $1 and product_id = $2 limit 1", [w.mog, product])).id;
}

async function creditSale(c: pg.PoolClient, w: World, bags: number) {
  await as(c, w.clerk.id);
  const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm Q', '+252615550001', null, 1000000) as id", [w.mog])).id;
  const r = (await one<{ r: { order_id: string } }>(c, "select post_counter_sale($1, $2::jsonb, $3, null) r", [w.mog, lines([w.dairy, bags]), cust])).r;
  const inv = await one<{ invoice_id: string }>(c, "select invoice_id from invoice_status where order_id = $1", [r.order_id]);
  return { cust, order: r.order_id, invoice: inv.invoice_id };
}

describe("quality pass: stock ledger", () => {
  it("a stock count cannot move a lot of another product or another branch", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 100 }, { product: w.layers, bags: 50 }]);
      const layersLot = await lotOf(c, w, w.layers);
      await as(c, w.store.id);
      // product dairy with the layers lot
      expect(await errorOf(c, "insert into stock_counts (branch_id, product_id, lot_id, counted_bags) values ($1,$2,$3,0)",
        [w.mog, w.dairy, layersLot])).toMatch(/does not belong/);
      // a THR storekeeper with a MOG lot id
      await asAdmin(c);
      const thrStore = await user(c, { role: "storekeeper", branch: w.thr, name: "Store THR" });
      await as(c, thrStore.id);
      expect(await errorOf(c, "insert into stock_counts (branch_id, product_id, lot_id, counted_bags) values ($1,$2,$3,0)",
        [w.thr, w.layers, layersLot])).toMatch(/does not belong|row-level security/);
      // and the ledger itself refuses a move that does not match its lot, whoever writes it
      await asAdmin(c);
      expect(await errorOf(c, "insert into stock_moves (branch_id, product_id, lot_id, qty_bags, reason) values ($1,$2,$3,-1,'count_adjust')",
        [w.mog, w.dairy, layersLot])).toMatch(/does not match its lot/);
      expect(Number((await one<{ b: number }>(c, "select sum(qty_bags) b from stock_moves where lot_id = $1", [layersLot])).b)).toBe(50);
    }));

  it("a draft receipt or count cannot be marked posted by hand", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.store.id);
      expect(await errorOf(c, "insert into receipts (branch_id, status, posted_at) values ($1, 'posted', now())", [w.mog]))
        .toMatch(/Post button/);
      const r = (await one<{ id: string }>(c, "insert into receipts (branch_id) values ($1) returning id", [w.mog])).id;
      expect(await errorOf(c, "update receipts set status = 'posted' where id = $1", [r])).toMatch(/Post button/);
      const s = (await one<{ id: string }>(c, "insert into stock_counts (branch_id, product_id, counted_bags) values ($1,$2,0) returning id", [w.mog, w.dairy])).id;
      expect(await errorOf(c, "update stock_counts set posted_at = now(), system_bags = 0 where id = $1", [s])).toMatch(/Post button/);
      // the real Post button still works
      await c.query("select post_stock_count($1)", [s]);
    }));
});

describe("quality pass: links and public pages", () => {
  it("a revoked order link stays dead; sharing the status again makes a new token", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await as(c, w.clerk.id);
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm A') id", [w.mog])).id;
      const ord = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb) id", [w.mog, cust, lines([w.dairy, 2])])).id;
      const t1 = (await one<{ t: string }>(c, "select order_status_link($1) t", [ord])).t;
      const link = (await one<{ id: string }>(c, "select id from order_links where order_id = $1", [ord])).id;
      await c.query("select revoke_order_link($1)", [link]);
      const t2 = (await one<{ t: string }>(c, "select order_status_link($1) t", [ord])).t;
      expect(t2).not.toBe(t1);
      await asService(c);
      expect((await one<{ j: unknown }>(c, "select public_order_link($1) j", [t1])).j).toBeNull();
      expect((await one<{ j: { state: string } }>(c, "select public_order_link($1) j", [t2])).j.state).toBe("ordered");
    }));

  it("an anonymous shop order never shows a stored customer's name, and is flagged for staff", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await as(c, w.clerk.id);
      await c.query("select create_customer($1, 'Hodan Abdi Warsame', '+252615550001')", [w.mog]);
      await asService(c);
      const t = (await one<{ t: string }>(c, "select public_shop_order('MOG', null, 'attacker', '0615550001', $1::jsonb, null) t",
        [lines([w.dairy, 1])])).t;
      const j = (await one<{ j: { order: { customer_name: string } } }>(c, "select public_order_link($1) j", [t])).j;
      expect(j.order.customer_name).toBe("attacker");
      expect(JSON.stringify(j)).not.toContain("Hodan");
      await asAdmin(c);
      const o = await one<{ note: string }>(c, "select o.note from orders o join order_links l on l.order_id = o.id where l.token = $1", [t]);
      expect(o.note).toMatch(/^CHECK: /);
    }));

  it("public order input is bounded: huge names, bad product ids, too many lines", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.clerk.id);
      const t = (await one<{ t: string }>(c, "select create_order_link($1) t", [w.mog])).t;
      await asService(c);
      expect(await errorOf(c, "select public_submit_order($1, 'x', '0612', $2::jsonb)", [t, JSON.stringify([{ product_id: "x", bags: 1 }])]))
        .toMatch(/whole number/);
      const many = JSON.stringify(Array.from({ length: 31 }, () => ({ product_id: w.dairy, bags: 1 })));
      expect(await errorOf(c, "select public_submit_order($1, 'x', '0612', $2::jsonb)", [t, many])).toMatch(/too many/);
      expect(await errorOf(c, "select public_submit_order($1, 'x', $2, $3::jsonb)", [t, "1".repeat(50), lines([w.dairy, 1])]))
        .toMatch(/too long/);
    }));

  it("a customer page older than 365 days shows nothing", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.clerk.id);
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm P', '+252615550009') id", [w.mog])).id;
      const tok = (await one<{ t: string }>(c, "select make_customer_page($1) t", [cust])).t;
      await asService(c);
      expect((await one<{ j: unknown }>(c, "select public_customer_page($1) j", [tok])).j).not.toBeNull();
      await asAdmin(c);
      await c.query("update customer_pages set created_at = now() - interval '366 days' where token = $1", [tok]);
      await asService(c);
      expect((await one<{ j: unknown }>(c, "select public_customer_page($1) j", [tok])).j).toBeNull();
      // staff sending the page again gives a fresh one
      await as(c, w.clerk.id);
      const tok2 = (await one<{ t: string }>(c, "select make_customer_page($1) t", [cust])).t;
      expect(tok2).not.toBe(tok);
    }));
});

describe("quality pass: money", () => {
  it("no payment against a cancelled invoice, and no payment dated in the future", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 20 }]);
      const { cust, invoice } = await creditSale(c, w, 2);
      expect(await errorOf(c, "select record_payment($1, 100, 'cash', $2, null, current_date + 10)", [cust, invoice])).toMatch(/future/);
      await c.query("select void_invoice($1, 'wrong customer', true)", [invoice]);
      expect(await errorOf(c, "select record_payment($1, 100, 'cash', $2)", [cust, invoice])).toMatch(/cancelled/);
    }));

  it("order and invoice totals of another branch read as nothing", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 20 }]);
      const { order, invoice } = await creditSale(c, w, 3);
      await as(c, w.thrClerk.id);
      const r = await one<{ o: string; i: string | null }>(c, "select order_total($1) o, invoice_total($2) i", [order, invoice]);
      expect(Number(r.o)).toBe(0);
      expect(r.i).toBeNull();
      await as(c, w.clerk.id);
      expect(Number((await one<{ o: string }>(c, "select order_total($1) o", [order])).o)).toBe(7500);
    }));

  it("HR cannot set their own salary; the owner can", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await asAdmin(c);
      const hrUser = await user(c, { role: "hr", branch: w.mog, name: "HR MOG" });
      await as(c, hrUser.id);
      expect(await errorOf(c, "insert into salaries (staff_id, amount_minor, currency, valid_from) values ($1, 99999, 'USD', current_date)",
        [hrUser.staffId])).toMatch(/row-level security/);
      await c.query("insert into salaries (staff_id, amount_minor, currency, valid_from) values ($1, 30000, 'USD', current_date)", [w.clerk.staffId]);
      await as(c, w.owner.id);
      await c.query("insert into salaries (staff_id, amount_minor, currency, valid_from) values ($1, 40000, 'USD', current_date)", [hrUser.staffId]);
    }));
});

describe("quality pass: history and privileges", () => {
  it("audit_log and payments cannot be changed or truncated, not even by the service role", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 5 }]);
      await asService(c);
      expect(await errorOf(c, "update audit_log set action = 'x'")).toMatch(/append-only|permission denied/);
      expect(await errorOf(c, "delete from audit_log")).toMatch(/append-only|permission denied/);
      for (const t of ["audit_log", "customer_payments", "salary_payments", "dispatch_lines", "invoices"]) {
        expect(await errorOf(c, `truncate ${t} cascade`), t).toMatch(/append-only|permission denied/);
      }
      await asAdmin(c);
      expect(await errorOf(c, "truncate audit_log")).toMatch(/append-only/);
    }));

  it("anon holds no table privilege; nobody but the owner may truncate", () =>
    inTx(async (c) => {
      await asAdmin(c);
      const anon = await all(c, "select table_name, privilege_type from information_schema.role_table_grants where grantee = 'anon' and table_schema = 'public'");
      expect(anon).toEqual([]);
      const trunc = await all(c, `select table_name from information_schema.role_table_grants
        where grantee in ('authenticated', 'anon') and table_schema = 'public' and privilege_type in ('TRUNCATE', 'TRIGGER', 'REFERENCES')`);
      expect(trunc).toEqual([]);
    }));

  it("only the planning roles start a delivery run or record proof of delivery", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await asAdmin(c);
      const hrUser = await user(c, { role: "hr", branch: w.mog, name: "HR MOG" });
      const veh = (await one<{ id: string }>(c, "insert into vehicles (branch_id, plate) values ($1, 'KDA 001A') returning id", [w.mog])).id;
      const run = (await one<{ id: string }>(c, "insert into delivery_runs (branch_id, vehicle_id) values ($1, $2) returning id", [w.mog, veh])).id;
      await as(c, hrUser.id);
      expect(await errorOf(c, "select start_delivery_run($1)", [run])).toMatch(/not allowed/);
    }));

  it("an invite for a deactivated staff row cannot be used", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await asAdmin(c);
      const staff = (await one<{ id: string }>(c, "insert into staff (full_name, branch_id) values ('Left the company', $1) returning id", [w.mog])).id;
      await as(c, w.owner.id);
      const tok = (await one<{ t: string }>(c, "select create_invite('sales_clerk', $1, $2) t", [w.mog, staff])).t;
      await asAdmin(c);
      await c.query("update staff set is_active = false where id = $1", [staff]);
      const uid = crypto.randomUUID();
      await c.query("insert into auth.users (id, email) values ($1, $2)", [uid, `${uid}@test.local`]);
      await asService(c);
      expect(await errorOf(c, "select accept_invite($1, $2, '+252611111111', null)", [tok, uid])).toMatch(/expired/);
    }));
});

describe("quality pass: double tap", () => {
  it("the same request key creates one counter sale, one payment, one order", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 20 }]);
      await as(c, w.clerk.id);
      const count = async (t: string) => Number((await one<{ n: number }>(c, `select count(*) n from ${t}`)).n);
      const key = crypto.randomUUID();
      const sale = "select post_counter_sale($1, $2::jsonb, null, 'cash', null, $3) r";
      const r1 = (await one<{ r: { order_id: string } }>(c, sale, [w.mog, lines([w.dairy, 2]), key])).r;
      const before = [await count("orders"), await count("customer_payments"), await count("stock_moves")];
      const r2 = (await one<{ r: { order_id: string } }>(c, sale, [w.mog, lines([w.dairy, 2]), key])).r;
      expect(r2.order_id).toBe(r1.order_id);
      expect([await count("orders"), await count("customer_payments"), await count("stock_moves")]).toEqual(before);

      const { cust, invoice } = await creditSale(c, w, 1);
      const pk = crypto.randomUUID();
      const pay = "select record_payment($1, 500, 'cash', $2, null, null, $3) id";
      const p1 = (await one<{ id: string }>(c, pay, [cust, invoice, pk])).id;
      const p2 = (await one<{ id: string }>(c, pay, [cust, invoice, pk])).id;
      expect(p2).toBe(p1);
      expect(Number((await one<{ n: number }>(c, "select count(*) n from customer_payments where invoice_id = $1", [invoice])).n)).toBe(1);

      const ok = crypto.randomUUID();
      const o1 = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb, null, $4) id", [w.mog, cust, lines([w.dairy, 1]), ok])).id;
      const o2 = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb, null, $4) id", [w.mog, cust, lines([w.dairy, 1]), ok])).id;
      expect(o2).toBe(o1);
      // another user cannot replay someone else's key
      await as(c, w.clerk2.id);
      expect(await errorOf(c, "select create_order($1, $2, 'whatsapp', $3::jsonb, null, $4)", [w.mog, cust, lines([w.dairy, 1]), ok])).toMatch(/reused/);
      // nobody reads the key table directly
      expect(await errorOf(c, "select * from request_keys")).toMatch(/permission denied/);
    }));

  it("an expense with the same request key is stored once", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.owner.id);
      const k = crypto.randomUUID();
      const ins = "insert into expenses (branch_id, category, amount_minor, currency, request_id) values ($1, 'fuel', 1000, 'USD', $2) on conflict (request_id) do nothing";
      await c.query(ins, [w.mog, k]);
      await c.query(ins, [w.mog, k]);
      expect(Number((await one<{ n: number }>(c, "select count(*) n from expenses where request_id = $1", [k])).n)).toBe(1);
    }));
});
