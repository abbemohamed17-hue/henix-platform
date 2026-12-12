// F3: sales and payments saved on the phone while offline are sent later with a key made on the
// phone. The same key must create one sale / one payment and one set of stock moves, however
// often the phone sends it again (lost answers on weak 3G).
import { describe, expect, it } from "vitest";
import type pg from "pg";
import { as, asAdmin, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive, user, type World } from "./world";

const lines = (...l: [string, number][]) => JSON.stringify(l.map(([product_id, bags]) => ({ product_id, bags })));
const count = async (c: pg.PoolClient, sql: string, p: unknown[] = []) => Number((await one<{ n: number }>(c, sql, p)).n);
const SALE = "select post_counter_sale_once($1, $2, $3::jsonb, $4, $5, null, $6, $7, now() - interval '3 hours') r";
type Sale = { order_id: string; invoice_id: string; payment_id: string | null; replayed: boolean };

async function customer(c: pg.PoolClient, w: World, limit = 1000000) {
  await as(c, w.clerk.id);
  return (await one<{ id: string }>(c, "select create_customer($1, 'Farm Off', '+252615550009', null, $2) as id", [w.mog, limit])).id;
}

describe("offline queue: one key, one sale", () => {
  it("the same key sent twice creates one order, one invoice, one payment and one set of stock moves", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 20 }]);
      await as(c, w.clerk.id);
      const key = crypto.randomUUID();
      const r1 = (await one<{ r: Sale }>(c, SALE, [key, w.mog, lines([w.dairy, 3]), null, "cash", null, null])).r;
      expect(r1.replayed).toBe(false);
      const snap = async () => [
        await count(c, "select count(*) n from orders"), await count(c, "select count(*) n from invoices"),
        await count(c, "select count(*) n from customer_payments"), await count(c, "select count(*) n from stock_moves"),
      ];
      const before = await snap();
      const r2 = (await one<{ r: Sale }>(c, SALE, [key, w.mog, lines([w.dairy, 3]), null, "cash", null, null])).r;
      expect(r2.replayed).toBe(true);
      expect(r2.order_id).toBe(r1.order_id);
      expect(r2.payment_id).toBe(r1.payment_id);
      expect(await snap()).toEqual(before);
      expect(await count(c, "select coalesce(sum(available_bags),0) n from stock_available where branch_id = $1 and product_id = $2", [w.mog, w.dairy])).toBe(17);
      // the key row is there, readable by the branch
      expect(await count(c, "select count(*) n from offline_submissions where key = $1", [key])).toBe(1);
    }));

  it("a sale first tried on the normal screen and then queued with the same key is sold once", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 20 }]);
      await as(c, w.clerk.id);
      const key = crypto.randomUUID();
      const first = (await one<{ r: Sale }>(c, "select post_counter_sale($1, $2::jsonb, null, 'cash', null, $3, null) r", [w.mog, lines([w.dairy, 2]), key])).r;
      const moves = await count(c, "select count(*) n from stock_moves");
      const r = (await one<{ r: Sale }>(c, SALE, [key, w.mog, lines([w.dairy, 2]), null, "cash", null, null])).r;
      expect(r.order_id).toBe(first.order_id);
      expect(await count(c, "select count(*) n from stock_moves")).toBe(moves);
    }));

  it("a sale that fails at send time (not enough stock) leaves nothing; the same key works once stock is there", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 2 }]);
      await as(c, w.clerk.id);
      const key = crypto.randomUUID();
      const moves = await count(c, "select count(*) n from stock_moves");
      expect(await errorOf(c, SALE, [key, w.mog, lines([w.dairy, 5]), null, "cash", null, null])).toMatch(/not enough stock/);
      expect(await count(c, "select count(*) n from offline_submissions where key = $1", [key])).toBe(0);
      expect(await count(c, "select count(*) n from stock_moves")).toBe(moves);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await as(c, w.clerk.id);
      const r = (await one<{ r: Sale }>(c, SALE, [key, w.mog, lines([w.dairy, 5]), null, "cash", null, null])).r;
      expect(r.replayed).toBe(false);
    }));

  it("credit block is decided at send time; part payment and pay-within days are kept", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 20 }]);
      const small = await customer(c, w, 1000);
      expect(await errorOf(c, SALE, [crypto.randomUUID(), w.mog, lines([w.dairy, 2]), small, null, null, null])).toMatch(/credit limit/);
      const cust = await customer(c, w);
      const r = (await one<{ r: Sale }>(c, SALE, [crypto.randomUUID(), w.mog, lines([w.dairy, 2]), cust, "cash", 1000, 14])).r;
      const inv = await one<{ paid_minor: string; open_minor: string; terms_days: number }>(c,
        "select paid_minor, open_minor, terms_days from invoice_status where invoice_id = $1", [r.invoice_id]);
      expect([Number(inv.paid_minor), Number(inv.open_minor), inv.terms_days]).toEqual([1000, 4000, 14]);
    }));

  it("the same key sent twice records one payment", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 20 }]);
      const cust = await customer(c, w);
      const sale = (await one<{ r: Sale }>(c, SALE, [crypto.randomUUID(), w.mog, lines([w.dairy, 2]), cust, null, null, 7])).r;
      const key = crypto.randomUUID();
      const PAY = "select record_payment_once($1, $2, 1500, 'cash', $3, 'X1', current_date - 1, now()) r";
      const p1 = (await one<{ r: { payment_id: string; replayed: boolean } }>(c, PAY, [key, cust, sale.invoice_id])).r;
      const p2 = (await one<{ r: { payment_id: string; replayed: boolean } }>(c, PAY, [key, cust, sale.invoice_id])).r;
      expect(p1.replayed).toBe(false);
      expect(p2.replayed).toBe(true);
      expect(p2.payment_id).toBe(p1.payment_id);
      expect(await count(c, "select count(*) n from customer_payments where invoice_id = $1", [sale.invoice_id])).toBe(1);
      expect((await one<{ d: boolean }>(c, "select paid_on = current_date - 1 d from customer_payments where id = $1", [p1.payment_id])).d).toBe(true);
      // a sale key cannot be replayed as a payment
      const saleKey = (await one<{ key: string }>(c, "select key from offline_submissions where order_id = $1", [sale.order_id])).key;
      expect(await errorOf(c, PAY, [saleKey, cust, sale.invoice_id])).toMatch(/reused/);
    }));
});

describe("offline queue: access", () => {
  it("another person, another branch or the wrong role cannot use or read the keys", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 20 }]);
      await as(c, w.clerk.id);
      const key = crypto.randomUUID();
      await c.query(SALE, [key, w.mog, lines([w.dairy, 1]), null, "cash", null, null]);
      // another clerk of the same branch cannot replay (and so read) someone else's result
      await as(c, w.clerk2.id);
      expect(await errorOf(c, SALE, [key, w.mog, lines([w.dairy, 1]), null, "cash", null, null])).toMatch(/reused/);
      // other branch, storekeeper, accountant, inactive: not allowed
      for (const u of [w.thrClerk, w.store, w.acctAll, w.inactive]) {
        await as(c, u.id);
        expect(await errorOf(c, SALE, [crypto.randomUUID(), w.mog, lines([w.dairy, 1]), null, "cash", null, null])).toMatch(/not allowed/);
      }
      await as(c, w.thrClerk.id);
      expect(await count(c, "select count(*) n from offline_submissions")).toBe(0);
      await as(c, w.clerk2.id);
      expect(await count(c, "select count(*) n from offline_submissions")).toBe(1);
      // nobody writes the table directly
      expect(await errorOf(c, "insert into offline_submissions (branch_id, key, kind, user_id, result) values ($1, gen_random_uuid(), 'payment', $2, '{}')",
        [w.mog, w.clerk2.id])).toMatch(/permission denied/);
      expect(await errorOf(c, "delete from offline_submissions")).toMatch(/permission denied/);
      expect(await errorOf(c, "select _offline_claim($1, $2, 'payment')", [w.mog, key])).toMatch(/permission denied/);
      await as(c, null);
      expect(await errorOf(c, SALE, [crypto.randomUUID(), w.mog, lines([w.dairy, 1]), null, "cash", null, null])).toMatch(/permission denied/);
      await asAdmin(c);
      const thrStore = await user(c, { role: "sales_clerk", branch: w.thr, name: "THR 2" });
      await as(c, thrStore.id);
      expect(await errorOf(c, "select record_payment_once(gen_random_uuid(), (select id from customers where branch_id = $1 limit 1), 100, 'cash', null, null, null, now())", [w.mog]))
        .toMatch(/not found|not allowed/);
    }));
});
