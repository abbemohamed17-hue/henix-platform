import { describe, expect, it } from "vitest";
import { all, as, asAdmin, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive, type World } from "./world";
import type pg from "pg";

const lines = (...l: [string, number][]) => JSON.stringify(l.map(([product_id, bags]) => ({ product_id, bags })));
const stock = async (c: pg.PoolClient, w: World, product: string) =>
  Number((await one<{ b: number }>(c, "select coalesce(sum(qty_bags), 0) b from stock_moves where branch_id = $1 and product_id = $2", [w.mog, product])).b);

async function creditSale(c: pg.PoolClient, w: World, bags: number) {
  await as(c, w.clerk.id);
  const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm C', null, null, 1000000) as id", [w.mog])).id;
  const r = (await one<{ r: { order_id: string } }>(c, "select post_counter_sale($1, $2::jsonb, $3, null) r", [w.mog, lines([w.dairy, bags]), cust])).r;
  const inv = await one<{ invoice_id: string; number: string; total_minor: number }>(c, "select * from invoice_status where order_id = $1", [r.order_id]);
  return { cust, order: r.order_id, inv };
}

describe("invoice corrections and cancelling", () => {
  it("a correction changes the effective total and the balance, never the invoice row", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 20 }]);
      const { cust, inv } = await creditSale(c, w, 4); // 4 x 25.00
      expect(Number(inv.total_minor)).toBe(10000);
      const no = (await one<{ n: string }>(c, "select correct_invoice($1, 9000, 'discount agreed') n", [inv.invoice_id])).n;
      expect(no).toBe(`${inv.number}-C1`);
      const s = await one<{ total_minor: number; original_minor: number; is_void: boolean }>(c, "select * from invoice_status where invoice_id = $1", [inv.invoice_id]);
      expect(s).toMatchObject({ total_minor: "9000", original_minor: "10000", is_void: false });
      expect(Number((await one<{ b: number }>(c, "select balance_minor b from customer_balances where customer_id = $1", [cust])).b)).toBe(9000);
      expect(await errorOf(c, "select correct_invoice($1, 8000, '')", [inv.invoice_id])).toMatch(/reason/);
    }));

  it("cancelling returns the bags to stock, clears the balance and leaves sales reports", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 20 }]);
      const { cust, order, inv } = await creditSale(c, w, 5);
      expect(await stock(c, w, w.dairy)).toBe(15);
      await c.query("select void_invoice($1, 'wrong customer', true)", [inv.invoice_id]);
      expect(await stock(c, w, w.dairy)).toBe(20);
      expect(Number((await one<{ b: number }>(c, "select balance_minor b from customer_balances where customer_id = $1", [cust])).b)).toBe(0);
      expect((await one<{ s: string }>(c, "select status s from orders where id = $1", [order])).s).toBe("cancelled");
      expect((await one<{ v: boolean }>(c, "select is_void v from invoice_status where invoice_id = $1", [inv.invoice_id])).v).toBe(true);
      await as(c, w.owner.id);
      expect(Number((await one<{ n: number }>(c, "select count(*) n from sales_lines where order_id = $1", [order])).n)).toBe(0);
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select void_invoice($1, 'again', false)", [inv.invoice_id])).toMatch(/already cancelled/);
      expect(await errorOf(c, "select correct_invoice($1, 100, 'x')", [inv.invoice_id])).toMatch(/cancelled/);
    }));

  it("a paid sale can be cancelled: the money is refunded and the bags come back", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 20 }]);
      await as(c, w.clerk.id);
      const r = (await one<{ r: { order_id: string } }>(c, "select post_counter_sale($1, $2::jsonb, null, 'mobile_money') r", [w.mog, lines([w.dairy, 2])])).r;
      const inv = await one<{ invoice_id: string }>(c, "select invoice_id from invoice_status where order_id = $1", [r.order_id]);
      expect(await stock(c, w, w.dairy)).toBe(18);
      await c.query("select void_invoice($1, 'wrong product', true)", [inv.invoice_id]);
      expect(await stock(c, w, w.dairy)).toBe(20);
      const s = await one<{ total_minor: string; paid_minor: string; open_minor: string; is_void: boolean }>(c, "select * from invoice_status where invoice_id = $1", [inv.invoice_id]);
      expect(s).toMatchObject({ total_minor: "0", paid_minor: "0", open_minor: "0", is_void: true });
      const pays = await all<{ amount_minor: string; method: string }>(c, "select amount_minor, method from customer_payments where invoice_id = $1 order by created_at", [inv.invoice_id]);
      expect(pays.map((p) => [Number(p.amount_minor), p.method])).toEqual([[5000, "mobile_money"], [-5000, "mobile_money"]]);
    }));

  it("a refund splits over the methods that were paid", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 20 }]);
      const { cust, inv } = await creditSale(c, w, 4); // 100.00
      await c.query("select record_payment($1, 6000, 'cash', $2, null, null)", [cust, inv.invoice_id]);
      await c.query("select record_payment($1, 4000, 'mobile_money', $2, null, null)", [cust, inv.invoice_id]);
      await c.query("select void_invoice($1, 'wrong', true)", [inv.invoice_id]);
      const net = await all<{ method: string; n: string }>(c, "select method, sum(amount_minor) n from customer_payments where invoice_id = $1 group by method order by method", [inv.invoice_id]);
      expect(net.map((r) => [r.method, Number(r.n)])).toEqual([["cash", 0], ["mobile_money", 0]]);
    }));

  it("lowering a paid invoice refunds the difference", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 20 }]);
      await as(c, w.clerk.id);
      const r = (await one<{ r: { order_id: string } }>(c, "select post_counter_sale($1, $2::jsonb, null, 'cash') r", [w.mog, lines([w.dairy, 2])])).r;
      const inv = await one<{ invoice_id: string }>(c, "select invoice_id from invoice_status where order_id = $1", [r.order_id]);
      await c.query("select correct_invoice($1, 4000, 'discount')", [inv.invoice_id]);
      const s = await one<{ total_minor: string; paid_minor: string; open_minor: string }>(c, "select * from invoice_status where invoice_id = $1", [inv.invoice_id]);
      expect(s).toMatchObject({ total_minor: "4000", paid_minor: "4000", open_minor: "0" });
      expect(await errorOf(c, "select record_payment((select customer_id from invoices where id = $1), -100, 'cash', $1, null, null)", [inv.invoice_id])).toMatch(/more than zero/);
    }));

  it("adjustments cannot be written or changed directly", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 20 }]);
      await as(c, w.clerk.id);
      const r = (await one<{ r: { order_id: string } }>(c, "select post_counter_sale($1, $2::jsonb, null, 'cash') r", [w.mog, lines([w.dairy, 2])])).r;
      const inv = await one<{ invoice_id: string }>(c, "select invoice_id from invoice_status where order_id = $1", [r.order_id]);
      expect(await errorOf(c, "insert into invoice_adjustments (branch_id, invoice_id, number, kind, amount_minor, currency, reason) values ($1, $2, 'X', 'void', 0, 'USD', 'x')", [w.mog, inv.invoice_id])).not.toBeNull();
      await as(c, w.store.id);
      expect(await errorOf(c, "select correct_invoice($1, 4000, 'x')", [inv.invoice_id])).toMatch(/not allowed|not found/);
      await as(c, w.clerk.id);
      await c.query("select correct_invoice($1, 6000, 'price was wrong')", [inv.invoice_id]);
      await asAdmin(c);
      expect(await errorOf(c, "update invoice_adjustments set reason = 'y'")).toMatch(/append-only/);
      expect(await errorOf(c, "delete from invoice_adjustments")).toMatch(/append-only/);
      expect(Number((await one<{ n: number }>(c, "select count(*) n from audit_log where table_name = 'invoice_adjustments'")).n)).toBeGreaterThan(0);
    }));

  it("every sales report total equals the sum of invoice totals after corrections and cancellations", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 40 }]);
      const a = await creditSale(c, w, 4); // 100.00
      await creditSale(c, w, 2); // 50.00
      const d = await creditSale(c, w, 1); // 25.00, cancelled below
      await c.query("select correct_invoice($1, 3, 'nearly free')", [a.inv.invoice_id]);
      await c.query("select correct_invoice($1, 12000, 'price up')", [a.inv.invoice_id]);
      await c.query("select void_invoice($1, 'wrong', true)", [d.inv.invoice_id]);
      await as(c, w.owner.id);
      const want = Number((await one<{ s: string }>(c, "select sum(total_minor) s from invoice_status where branch_id = $1", [w.mog])).s);
      expect(want).toBe(12000 + 5000);
      for (const v of ["sales_by_day", "sales_by_product", "sales_by_staff", "sales_by_channel", "sales_lines"]) {
        const col = v === "sales_lines" ? "amount_minor" : "total_minor";
        expect(Number((await one<{ s: string }>(c, `select sum(${col}) s from ${v} where branch_id = $1`, [w.mog])).s), v).toBe(want);
      }
      const day = Number((await one<{ s: string }>(c, "select sum(sales_minor) s from daily_overview where branch_id = $1", [w.mog])).s);
      expect(day).toBe(want);
      const prod = await all<{ product_name: string; total_minor: string; bags: number }>(c, "select product_name, sum(total_minor) total_minor, sum(bags) bags from sales_by_product where branch_id = $1 group by 1 order by 1", [w.mog]);
      expect(prod.map((p) => [p.product_name, Number(p.total_minor), Number(p.bags)])).toContainEqual(["Correction", 2000, 0]);
    }));

  it("the credit check follows the same balance as customer_balances (a cancelled sale frees the credit)", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 40 }]);
      await as(c, w.clerk.id);
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Limit Farm', null, null, 10000) as id", [w.mog])).id;
      const sell = async (bags: number) => {
        const o = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb) id", [w.mog, cust, lines([w.dairy, bags])])).id;
        await c.query("select confirm_order($1)", [o]);
        await c.query("select post_dispatch($1)", [o]);
        return (await one<{ id: string }>(c, "select id from invoices where order_id = $1", [o])).id;
      };
      const inv = await sell(3); // 75.00 of a 100.00 limit
      // since 0062 the order is already refused when it is made
      expect(await errorOf(c, "select create_order($1, $2, 'whatsapp', $3::jsonb)", [w.mog, cust, lines([w.dairy, 4])])).toMatch(/credit limit/);
      await c.query("select void_invoice($1, 'wrong', true)", [inv]);
      expect(Number((await one<{ b: string }>(c, "select balance_minor b from customer_balances where customer_id = $1", [cust])).b)).toBe(0);
      const o2 = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb) id", [w.mog, cust, lines([w.dairy, 4])])).id;
      expect(await errorOf(c, "select confirm_order($1)", [o2])).toBeNull(); // 100.00 fits again
    }));

  it("a correction re-derives the order status like a payment does", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 40 }]);
      await as(c, w.clerk.id);
      const status = async (order: string) => (await one<{ s: string }>(c, "select status s from orders where id = $1", [order])).s;
      // paid sale corrected up: money is open again
      const r = (await one<{ r: { order_id: string } }>(c, "select post_counter_sale($1, $2::jsonb, null, 'cash') r", [w.mog, lines([w.dairy, 2])])).r;
      const inv = (await one<{ invoice_id: string }>(c, "select invoice_id from invoice_status where order_id = $1", [r.order_id])).invoice_id;
      expect(await status(r.order_id)).toBe("paid");
      await c.query("select correct_invoice($1, 7000, 'price up')", [inv]);
      expect(await status(r.order_id)).not.toBe("paid");
      // and corrected down to what was paid: paid again
      await c.query("select correct_invoice($1, 5000, 'back')", [inv]);
      expect(await status(r.order_id)).toBe("paid");
      // credit sale, part paid, corrected down to the amount paid
      const { cust, order, inv: i2 } = await creditSale(c, w, 4); // 100.00
      await c.query("select record_payment($1, 6000, 'cash', $2, null, null)", [cust, i2.invoice_id]);
      expect(await status(order)).not.toBe("paid");
      await c.query("select correct_invoice($1, 6000, 'discount')", [i2.invoice_id]);
      expect(await status(order)).toBe("paid");
    }));

  it("one payment has a hard maximum of 10,000,000.00; normal overpayment is allowed", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 20 }]);
      const { cust, inv } = await creditSale(c, w, 1); // 25.00
      expect(await errorOf(c, "select record_payment($1, 1000000001, 'cash', $2, null, null)", [cust, inv.invoice_id])).toMatch(/too large/);
      expect(await errorOf(c, "select record_payment($1, 9000000000000000, 'cash', $2, null, null)", [cust, inv.invoice_id])).toMatch(/too large/);
      expect(await errorOf(c, "select record_payment($1, 3000, 'cash', $2, null, null)", [cust, inv.invoice_id])).toBeNull();
    }));
});

describe("remove a wrong order with one button", () => {
  it("an open order is cancelled; a paid counter sale is refunded and the bags come back", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 20 }]);
      await as(c, w.clerk.id);
      const r = (await one<{ r: { order_id: string } }>(c, "select post_counter_sale($1, $2::jsonb, null, 'cash') r", [w.mog, lines([w.dairy, 3])])).r;
      expect(await stock(c, w, w.dairy)).toBe(17);
      expect(await errorOf(c, "select remove_order($1, ' ')", [r.order_id])).toMatch(/reason/);
      await c.query("select remove_order($1, 'wrong order')", [r.order_id]);
      expect(await stock(c, w, w.dairy)).toBe(20);
      expect((await one<{ s: string }>(c, "select status s from orders where id = $1", [r.order_id])).s).toBe("cancelled");
      const s = await one<{ paid_minor: string; is_void: boolean }>(c, "select * from invoice_status where order_id = $1", [r.order_id]);
      expect(s).toMatchObject({ paid_minor: "0", is_void: true });
      expect(await errorOf(c, "select remove_order($1, 'again')", [r.order_id])).toMatch(/already cancelled/);

      const { cust, order } = await creditSale(c, w, 1);
      const open = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb) id", [w.mog, cust, lines([w.dairy, 2])])).id;
      await c.query("select remove_order($1, 'typo')", [open]);
      expect(await one(c, "select status, cancel_reason from orders where id = $1", [open])).toMatchObject({ status: "cancelled", cancel_reason: "typo" });
      await c.query("select remove_order($1, 'wrong customer')", [order]);
      expect((await one<{ r: string }>(c, "select cancel_reason r from orders where id = $1", [order])).r).toBe("wrong customer");
      expect(await stock(c, w, w.dairy)).toBe(20);
    }));

  it("staff without selling rights cannot remove an order", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 5 }]);
      const { order } = await creditSale(c, w, 1);
      await as(c, w.store.id);
      expect(await errorOf(c, "select remove_order($1, 'x')", [order])).toMatch(/not allowed|permission/i);
    }));
});
