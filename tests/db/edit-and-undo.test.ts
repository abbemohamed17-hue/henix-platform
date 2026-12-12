import { describe, expect, it } from "vitest";
import { all, as, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive, type World } from "./world";
import type pg from "pg";

const lines = (...l: [string, number][]) => JSON.stringify(l.map(([product_id, bags]) => ({ product_id, bags })));
const stock = async (c: pg.PoolClient, w: World, product: string) =>
  Number((await one<{ b: number }>(c, "select coalesce(sum(qty_bags), 0) b from stock_moves where branch_id = $1 and product_id = $2", [w.mog, product])).b);
const balance = async (c: pg.PoolClient, cust: string) =>
  Number((await one<{ b: number }>(c, "select balance_minor b from customer_balances where customer_id = $1", [cust])).b);
const customer = async (c: pg.PoolClient, w: World, limit: number | null = null) =>
  (await one<{ id: string }>(c, "select create_customer($1, 'Farm P', null, null, $2) as id", [w.mog, limit])).id;

describe("expenses: edit and cancel, never delete", () => {
  it("the owner edits and cancels; reports leave a cancelled expense out; delete is refused", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.clerk.id);
      const id = (await one<{ id: string }>(c, "insert into expenses (branch_id, category, amount_minor, currency) values ($1, 'Rent', 20000, 'USD') returning id", [w.mog])).id;
      await as(c, w.owner.id);
      await c.query("select edit_expense($1, null, 'Rent', 'December', 25000)", [id]);
      expect(Number((await one<{ t: number }>(c, "select sum(total_minor) t from expenses_by_category where branch_id = $1", [w.mog])).t)).toBe(25000);
      expect(await errorOf(c, "select cancel_expense($1, '')", [id])).toMatch(/reason/);
      await c.query("select cancel_expense($1, 'typed twice')", [id]);
      expect((await one<{ n: number }>(c, "select count(*)::int n from expenses_by_category where branch_id = $1", [w.mog])).n).toBe(0);
      expect((await one<{ n: number }>(c, "select count(*)::int n from expenses_by_day where branch_id = $1", [w.mog])).n).toBe(0);
      expect(await errorOf(c, "select edit_expense($1, null, 'Rent', null, 100)", [id])).toMatch(/cancelled/);
      // the row stays, and nobody deletes or changes it directly
      expect(await errorOf(c, "delete from expenses where id = $1", [id])).toMatch(/permission/);
      expect((await one<{ r: string }>(c, "select cancel_reason r from expenses where id = $1", [id])).r).toBe("typed twice");
      expect(await errorOf(c, "update expenses set amount_minor = 1 where id = $1", [id])).toMatch(/permission/);
    }));

  it("a sales clerk changes only their own expenses", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.clerk.id);
      const id = (await one<{ id: string }>(c, "insert into expenses (branch_id, category, amount_minor, currency) values ($1, 'Fuel', 3000, 'USD') returning id", [w.mog])).id;
      await c.query("select edit_expense($1, null, 'Fuel', 'truck', 3500)", [id]);
      await as(c, w.clerk2.id);
      expect(await errorOf(c, "select cancel_expense($1, 'not mine')", [id])).toMatch(/only the owner/);
      await as(c, w.store.id);
      expect(await errorOf(c, "select cancel_expense($1, 'x')", [id])).not.toBeNull();
    }));
});

describe("undo a wrongly typed payment", () => {
  it("a negative row points at the payment, the balance comes back, the order is no longer paid", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await as(c, w.clerk.id);
      const cust = await customer(c, w);
      const r = (await one<{ r: { order_id: string; invoice_id: string } }>(c, "select post_counter_sale($1, $2::jsonb, $3, null) r", [w.mog, lines([w.dairy, 2]), cust])).r;
      const pay = await c.query("select record_payment($1, 5000, 'cash', $2, null, null) id", [cust, r.invoice_id]);
      const payId = pay.rows[0].id as string;
      expect((await one<{ s: string }>(c, "select status s from orders where id = $1", [r.order_id])).s).toBe("paid");
      expect(await balance(c, cust)).toBe(0);
      const no = (await one<{ n: string }>(c, "select undo_payment($1, 'wrong customer') n", [payId])).n;
      expect(no).toMatch(/^PAY-MOG-/);
      expect(await balance(c, cust)).toBe(5000);
      expect((await one<{ s: string }>(c, "select status s from orders where id = $1", [r.order_id])).s).toBe("delivered");
      expect(await errorOf(c, "select undo_payment($1, 'again')", [payId])).toMatch(/already undone/);
      const undo = await one<{ id: string }>(c, "select id from customer_payments where reverses_payment_id = $1", [payId]);
      expect(await errorOf(c, "select undo_payment($1, 'x')", [undo.id])).toMatch(/not a refund/);
      expect(await errorOf(c, "select undo_payment($1, '')", [payId])).not.toBeNull();
    }));

  it("money already refunded by a cancelled invoice cannot be undone again", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await as(c, w.clerk.id);
      const r = (await one<{ r: { invoice_id: string; payment_id: string } }>(c, "select post_counter_sale($1, $2::jsonb, null, 'cash') r", [w.mog, lines([w.dairy, 1])])).r;
      await c.query("select void_invoice($1, 'mistake', true)", [r.invoice_id]);
      expect(await errorOf(c, "select undo_payment($1, 'x')", [r.payment_id])).toMatch(/already given back/);
      await as(c, w.acctAll.id);
      expect(await errorOf(c, "select undo_payment($1, 'x')", [r.payment_id])).not.toBeNull();
    }));
});

describe("undo a stock entry", () => {
  it("takes the bags out with new ledger rows and marks the entry cancelled", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      const rec = await receive(c, w, [{ product: w.dairy, bags: 12 }, { product: w.layers, bags: 5 }]);
      expect(await stock(c, w, w.dairy)).toBe(12);
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select cancel_receipt($1, 'x')", [rec])).not.toBeNull();
      await as(c, w.store.id);
      expect(await errorOf(c, "select cancel_receipt($1, '')", [rec])).toMatch(/reason/);
      await c.query("select cancel_receipt($1, 'typed the wrong truck')", [rec]);
      expect(await stock(c, w, w.dairy)).toBe(0);
      expect(await stock(c, w, w.layers)).toBe(0);
      const moves = await all<{ reason: string }>(c, "select reason from stock_moves where ref_id = $1 order by reason", [rec]);
      expect(moves.map((m) => m.reason)).toEqual(["receipt", "receipt", "undo", "undo"]);
      expect((await one<{ s: string }>(c, "select status::text s from receipts where id = $1", [rec])).s).toBe("cancelled");
      expect(await errorOf(c, "select cancel_receipt($1, 'again')", [rec])).toMatch(/already undone/);
      expect(await errorOf(c, "update receipts set notes = 'x' where id = $1", [rec])).not.toBeNull();
    }));

  it("is refused when bags of the entry are already sold", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      const rec = await receive(c, w, [{ product: w.dairy, bags: 3 }]);
      await as(c, w.clerk.id);
      await c.query("select post_counter_sale($1, $2::jsonb, null, 'cash')", [w.mog, lines([w.dairy, 1])]);
      await as(c, w.owner.id);
      expect(await errorOf(c, "select cancel_receipt($1, 'x')", [rec])).toMatch(/already sold/);
      expect(await stock(c, w, w.dairy)).toBe(2);
    }));
});

describe("counter sale with part payment", () => {
  it("a named customer pays half now; the rest is their balance and the order is not paid", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await as(c, w.clerk.id);
      const cust = await customer(c, w);
      const r = (await one<{ r: { order_id: string; invoice_id: string; paid_minor: number } }>(c,
        "select post_counter_sale($1, $2::jsonb, $3, 'cash', null, gen_random_uuid(), 2500) r", [w.mog, lines([w.dairy, 2]), cust])).r;
      expect(Number(r.paid_minor)).toBe(2500);
      expect(await balance(c, cust)).toBe(2500);
      expect((await one<{ s: string }>(c, "select status s from orders where id = $1", [r.order_id])).s).toBe("delivered");
      await c.query("select record_payment($1, 2500, 'cash', $2, null, null)", [cust, r.invoice_id]);
      expect((await one<{ s: string }>(c, "select status s from orders where id = $1", [r.order_id])).s).toBe("paid");
    }));

  it("a walk-in pays everything, the credit limit counts only the rest, too much is capped", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select post_counter_sale($1, $2::jsonb, null, 'cash', null, null, 100)", [w.mog, lines([w.dairy, 1])])).toMatch(/walk-in/);
      const cust = await customer(c, w, 1000); // limit 10.00
      expect(await errorOf(c, "select post_counter_sale($1, $2::jsonb, $3, 'cash', null, null, 1000)", [w.mog, lines([w.dairy, 1]), cust])).toMatch(/credit limit/);
      await c.query("select post_counter_sale($1, $2::jsonb, $3, 'cash', null, null, 1500)", [w.mog, lines([w.dairy, 1]), cust]);
      expect(await balance(c, cust)).toBe(1000);
      const r = (await one<{ r: { paid_minor: number } }>(c, "select post_counter_sale($1, $2::jsonb, null, 'cash', null, null, 99999) r", [w.mog, lines([w.dairy, 1])])).r;
      expect(Number(r.paid_minor)).toBe(2500);
      expect(await errorOf(c, "select post_counter_sale($1, $2::jsonb, $3, 'cash', null, null, -1)", [w.mog, lines([w.dairy, 1]), cust])).toMatch(/below zero/);
    }));
});
