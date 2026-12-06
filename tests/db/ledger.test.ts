import { describe, expect, it } from "vitest";
import { all, as, asAdmin, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive, type World } from "./world";
import type pg from "pg";

const stock = async (c: pg.PoolClient, w: World, product: string) =>
  (await one<{ bags: number }>(c, "select bags from stock_by_product where branch_id = $1 and product_id = $2", [w.mog, product])).bags;
const movesSum = async (c: pg.PoolClient, w: World, product: string) =>
  Number((await one<{ s: string }>(c, "select coalesce(sum(qty_bags),0) s from stock_moves where branch_id = $1 and product_id = $2", [w.mog, product])).s);
const lines = (...l: [string, number][]) => JSON.stringify(l.map(([product_id, bags]) => ({ product_id, bags })));

describe("stock ledger (phase 1)", () => {
  it("posting the same receipt twice changes stock once", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      const r = await receive(c, w, [{ product: w.dairy, bags: 40 }, { product: w.layers, bags: 12 }]);
      expect(await stock(c, w, w.dairy)).toBe(40);
      await c.query("select post_receipt($1)", [r]);
      await c.query("select post_receipt($1)", [r]);
      expect(await stock(c, w, w.dairy)).toBe(40);
      expect(await stock(c, w, w.layers)).toBe(12);
      expect(await all(c, "select * from finished_lots")).toHaveLength(2);
      // posted receipt is frozen
      expect(await errorOf(c, "update receipt_lines set bags_received = 99 where receipt_id = $1", [r])).toMatch(/posted/);
    }));

  it("stock always equals the sum of the moves", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 30 }]);
      await receive(c, w, [{ product: w.dairy, bags: 15 }]);
      await as(c, w.clerk.id);
      await c.query("select post_counter_sale($1, $2::jsonb)", [w.mog, lines([w.dairy, 33])]);
      await as(c, w.store.id);
      const cnt = (await one<{ id: string }>(c,
        "insert into stock_counts (branch_id, product_id, counted_bags) values ($1, $2, 10) returning id", [w.mog, w.dairy])).id;
      expect((await one<{ d: number }>(c, "select post_stock_count($1) d", [cnt])).d).toBe(-2);
      expect(await stock(c, w, w.dairy)).toBe(10);
      expect(await movesSum(c, w, w.dairy)).toBe(10);
      const lots = await all<{ bags: number }>(c, "select bags from stock_by_lot where product_id = $1 order by lot_no", [w.dairy]);
      expect(lots.map((l) => l.bags)).toEqual([0, 10]); // oldest lot used first
    }));

  it("stock_moves cannot be updated, deleted or written directly by anyone", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 5 }]);
      for (const u of [w.owner.id, w.store.id]) {
        await as(c, u);
        expect(await errorOf(c, "update stock_moves set qty_bags = 500")).toMatch(/permission denied|append-only/);
        expect(await errorOf(c, "delete from stock_moves")).toMatch(/permission denied|append-only/);
        const lot = (await one<{ id: string }>(c, "select id from finished_lots limit 1")).id;
        expect(await errorOf(c,
          "insert into stock_moves (branch_id, product_id, lot_id, qty_bags, reason) values ($1,$2,$3,100,'receipt')",
          [w.mog, w.dairy, lot])).toMatch(/permission denied/);
      }
      await asAdmin(c); // even the database owner
      expect(await errorOf(c, "update stock_moves set qty_bags = 500")).toMatch(/append-only/);
      expect(await errorOf(c, "delete from stock_moves")).toMatch(/append-only/);
      await as(c, w.store.id);
      expect(await stock(c, w, w.dairy)).toBe(5);
    }));

  it("low-stock flag follows the reorder level", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }, { product: w.layers, bags: 50 }]);
      await as(c, w.store.id);
      const rows = await all<{ product_id: string; is_low: boolean }>(c, "select product_id, is_low from stock_by_product where branch_id = $1", [w.mog]);
      expect(rows.find((r) => r.product_id === w.dairy)?.is_low).toBe(true);
      expect(rows.find((r) => r.product_id === w.layers)?.is_low).toBe(false);
    }));

  it("audit_log records stock and price changes", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await as(c, w.owner.id);
      await c.query("insert into product_prices (product_id, branch_id, price_minor, currency) values ($1,$2,2700,'USD')", [w.dairy, w.mog]);
      const t = await all<{ table_name: string }>(c, "select distinct table_name from audit_log");
      const names = t.map((x) => x.table_name);
      expect(names).toEqual(expect.arrayContaining(["stock_moves", "receipts", "product_prices"]));
    }));
});

describe("selling (phase 2)", () => {
  it("a dispatch cannot take a lot below zero or exceed the ordered bags", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await as(c, w.clerk.id);
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm A', '+252615555555') as id", [w.mog])).id;
      const ord = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb) id", [w.mog, cust, lines([w.dairy, 15])])).id;
      await c.query("select confirm_order($1)", [ord]);
      const lots = await all<{ lot_id: string }>(c, "select lot_id from stock_by_lot order by lot_no");
      const ol = (await one<{ id: string }>(c, "select id from order_lines where order_id = $1", [ord])).id;

      // 15 bags from a 10-bag lot: below zero
      expect(await errorOf(c, "select post_dispatch($1, 'KDA 1', 'Ali', null, $2::jsonb)",
        [ord, JSON.stringify([{ order_line_id: ol, lot_id: lots[0].lot_id, bags: 15 }])])).toMatch(/not enough bags in the lot/);
      // more than ordered
      expect(await errorOf(c, "select post_dispatch($1, 'KDA 1', 'Ali', null, $2::jsonb)",
        [ord, JSON.stringify([{ order_line_id: ol, lot_id: lots[0].lot_id, bags: 10 }, { order_line_id: ol, lot_id: lots[1].lot_id, bags: 10 }])]))
        .toMatch(/must equal the ordered bags/);
      expect(await movesSum(c, w, w.dairy)).toBe(20);

      // oldest lots by default
      await c.query("select post_dispatch($1, 'KDA 1', 'Ali', '+2526')", [ord]);
      const after = await all<{ bags: number }>(c, "select bags from stock_by_lot order by lot_no");
      expect(after.map((l) => l.bags)).toEqual([0, 5]);
      const inv = await one<{ total_minor: string; number: string }>(c, "select total_minor, number from invoices where order_id = $1", [ord]);
      expect(Number(inv.total_minor)).toBe(15 * 2500);
      expect(inv.number).toMatch(/^INV-MOG-\d{4}-0001$/);
      expect((await one<{ status: string }>(c, "select status from orders where id = $1", [ord])).status).toBe("loaded");
      // a second dispatch of the same order is refused
      expect(await errorOf(c, "select post_dispatch($1)", [ord])).not.toBeNull();
    }));

  it("confirming reserves stock: a second order cannot take the same bags", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await as(c, w.clerk.id);
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm A') as id", [w.mog])).id;
      const o1 = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb) id", [w.mog, cust, lines([w.dairy, 8])])).id;
      const o2 = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb) id", [w.mog, cust, lines([w.dairy, 5])])).id;
      await c.query("select confirm_order($1)", [o1]);
      expect(await errorOf(c, "select confirm_order($1)", [o2])).toMatch(/not enough stock/);
      expect((await one<{ available_bags: number }>(c, "select available_bags from stock_available where product_id = $1", [w.dairy])).available_bags).toBe(2);
    }));

  it("a counter sale writes order, dispatch, invoice and payment, or nothing at all", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }, { product: w.layers, bags: 3 }]);
      await as(c, w.clerk.id);
      const count = async () => {
        const r = await one<Record<string, string>>(c, `select
          (select count(*) from orders) o, (select count(*) from dispatches) d, (select count(*) from invoices) i,
          (select count(*) from customer_payments) p, (select count(*) from stock_moves) m`);
        return Object.values(r).map(Number);
      };
      const before = await count();
      // layers only has 3: the whole sale must fail
      expect(await errorOf(c, "select post_counter_sale($1, $2::jsonb, null, 'cash')", [w.mog, lines([w.dairy, 2], [w.layers, 5])]))
        .toMatch(/not enough stock/);
      expect(await count()).toEqual(before);
      expect(await stock(c, w, w.dairy)).toBe(10);

      const res = (await one<{ r: { order_id: string; payment_id: string; total_minor: number } }>(c,
        "select post_counter_sale($1, $2::jsonb, null, 'mobile_money', 'EVC 123') r", [w.mog, lines([w.dairy, 2], [w.layers, 3])])).r;
      expect(res.total_minor).toBe(2 * 2500 + 3 * 2000);
      const after = await count();
      expect(after[0] - before[0]).toBe(1); // order
      expect(after[1] - before[1]).toBe(1); // dispatch
      expect(after[2] - before[2]).toBe(1); // invoice
      expect(after[3] - before[3]).toBe(1); // payment
      const o = await one<{ status: string; channel: string; sold_by_staff_id: string }>(c, "select * from orders where id = $1", [res.order_id]);
      expect(o).toMatchObject({ status: "paid", channel: "counter", sold_by_staff_id: w.clerk.staffId });
      expect(await stock(c, w, w.layers)).toBe(0);
      // walk-in cannot buy on credit
      expect(await errorOf(c, "select post_counter_sale($1, $2::jsonb, null, null)", [w.mog, lines([w.dairy, 1])])).toMatch(/credit/);
    }));

  it("every order records the staff member who sold it; balances are invoices minus payments", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 50 }]);
      await as(c, w.clerk2.id);
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm B', null, null, 100000) as id", [w.mog])).id;
      const ord = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb) id", [w.mog, cust, lines([w.dairy, 4])])).id;
      await c.query("select confirm_order($1)", [ord]);
      await c.query("select post_dispatch($1)", [ord]);
      const inv = (await one<{ id: string }>(c, "select id from invoices where order_id = $1", [ord])).id;
      await c.query("select record_payment($1, 4000, 'cash', $2)", [cust, inv]);
      expect((await one<{ sold_by_staff_id: string }>(c, "select sold_by_staff_id from orders where id = $1", [ord])).sold_by_staff_id).toBe(w.clerk2.staffId);
      expect(Number((await one<{ b: string }>(c, "select balance_minor b from customer_balances where customer_id = $1", [cust])).b)).toBe(10000 - 4000);
      await c.query("select record_payment($1, 6000, 'bank', $2)", [cust, inv]);
      expect((await one<{ status: string }>(c, "select status from orders where id = $1", [ord])).status).toBe("paid");
      expect(await all(c, "select * from orders where sold_by_staff_id is null")).toHaveLength(0);
      // credit limit: 1000 USD limit, a 41-bag order (1025 USD) is refused
      const big = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb) id", [w.mog, cust, lines([w.dairy, 41])])).id;
      expect(await errorOf(c, "select confirm_order($1)", [big])).toMatch(/credit limit/);
    }));
});
