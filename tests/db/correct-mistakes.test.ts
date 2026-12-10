import { describe, expect, it } from "vitest";
import { all, as, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive, type World } from "./world";
import type pg from "pg";

const lines = (...l: [string, number][]) => JSON.stringify(l.map(([product_id, bags]) => ({ product_id, bags })));
const stock = async (c: pg.PoolClient, w: World, product: string) =>
  Number((await one<{ b: number }>(c, "select coalesce(sum(qty_bags), 0) b from stock_moves where branch_id = $1 and product_id = $2", [w.mog, product])).b);
const customer = async (c: pg.PoolClient, w: World, name: string) =>
  (await one<{ id: string }>(c, "select create_customer($1, $2, null, null, null) as id", [w.mog, name])).id;

describe("change an order that is not sent out yet", () => {
  it("customer and note change; a confirmed order goes back to new for the credit check", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await as(c, w.clerk.id);
      const a = await customer(c, w, "Farm A");
      const b = await customer(c, w, "Farm B");
      const order = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb, null) id", [w.mog, a, lines([w.dairy, 2])])).id;
      await c.query("select confirm_order($1)", [order]);
      await c.query("select edit_order_details($1, $2, 'after 2 pm')", [order, b]);
      const o = await one<{ customer_id: string; note: string; status: string }>(c, "select customer_id, note, status from orders where id = $1", [order]);
      expect(o).toEqual({ customer_id: b, note: "after 2 pm", status: "new" });
      // same customer, only the note: status stays
      await c.query("select confirm_order($1)", [order]);
      await c.query("select edit_order_details($1, $2, '')", [order, b]);
      expect((await one<{ s: string; n: string | null }>(c, "select status s, note n from orders where id = $1", [order]))).toEqual({ s: "confirmed", n: null });
      // a customer from another branch is refused
      await as(c, w.thrClerk.id);
      const other = (await one<{ id: string }>(c, "select create_customer($1, 'Far away', null, null, null) id", [w.thr])).id;
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select edit_order_details($1, $2, null)", [order, other])).toMatch(/not found/);
      await as(c, w.store.id);
      expect(await errorOf(c, "select edit_order_details($1, $2, null)", [order, a])).not.toBeNull();
      await as(c, w.clerk.id);
      await c.query("select post_dispatch($1, null, null, null, null)", [order]);
      expect(await errorOf(c, "select edit_order_details($1, $2, null)", [order, a])).toMatch(/Correct this sale/);
    }));
});

describe("correct a sale that is already sent out", () => {
  it("the invoice is cancelled, money and bags come back, a new order with the same lines opens", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }, { product: w.layers, bags: 10 }]);
      await as(c, w.clerk.id);
      const cust = await customer(c, w, "Farm C");
      const r = (await one<{ r: { order_id: string; invoice_id: string } }>(c,
        "select post_counter_sale($1, $2::jsonb, $3, 'cash') r", [w.mog, lines([w.dairy, 3], [w.layers, 2]), cust])).r;
      expect(await stock(c, w, w.dairy)).toBe(7);
      expect(await errorOf(c, "select correct_sale($1, ' ')", [r.order_id])).toMatch(/reason/);
      const fresh = (await one<{ id: string }>(c, "select correct_sale($1, 'wrong bags') id", [r.order_id])).id;
      expect(await stock(c, w, w.dairy)).toBe(10);
      expect((await one<{ v: boolean }>(c, "select invoice_is_void($1) v", [r.invoice_id])).v).toBe(true);
      const paid = Number((await one<{ p: number }>(c, "select coalesce(sum(amount_minor),0) p from customer_payments where invoice_id = $1", [r.invoice_id])).p);
      expect(paid).toBe(0);
      const n = await one<{ status: string; customer_id: string; corrects_order_id: string; note: string }>(c,
        "select status, customer_id, corrects_order_id, note from orders where id = $1", [fresh]);
      expect(n.status).toBe("new");
      expect(n.customer_id).toBe(cust);
      expect(n.corrects_order_id).toBe(r.order_id);
      expect(n.note).toMatch(/^Corrects ORD-MOG-/);
      const ls = await all<{ product_id: string; bags: number }>(c, "select product_id, bags from order_lines where order_id = $1 order by bags desc", [fresh]);
      expect(ls).toEqual([{ product_id: w.dairy, bags: 3 }, { product_id: w.layers, bags: 2 }]);
      // the new order is editable like any new order
      const l = (await one<{ id: string }>(c, "select id from order_lines where order_id = $1 and product_id = $2", [fresh, w.dairy])).id;
      await c.query("select edit_order_line($1, 1, 2500)", [l]);
      // once only, and never on an order that is not sent out
      expect(await errorOf(c, "select correct_sale($1, 'again')", [r.order_id])).toMatch(/already/);
      expect(await errorOf(c, "select correct_sale($1, 'x')", [fresh])).toMatch(/change it directly/);
      await as(c, w.acctAll.id);
      expect(await errorOf(c, "select correct_sale($1, 'x')", [fresh])).not.toBeNull();
    }));
});

describe("correct a posted stock entry", () => {
  it("undoes the entry and opens a draft with the same lines; refused once bags are sold", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      const rec = await receive(c, w, [{ product: w.dairy, bags: 12, cost: 1400 }]);
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select correct_receipt($1, 'x')", [rec])).not.toBeNull();
      await as(c, w.store.id);
      const draft = (await one<{ id: string }>(c, "select correct_receipt($1, 'typed 12, was 10') id", [rec])).id;
      expect(await stock(c, w, w.dairy)).toBe(0);
      const d = await one<{ status: string; corrects_receipt_id: string }>(c, "select status, corrects_receipt_id from receipts where id = $1", [draft]);
      expect(d).toEqual({ status: "draft", corrects_receipt_id: rec });
      const l = await one<{ id: string; bags_received: number; cost_per_bag_minor: string }>(c,
        "select id, bags_received, cost_per_bag_minor from receipt_lines where receipt_id = $1", [draft]);
      expect([l.bags_received, l.cost_per_bag_minor]).toEqual([12, "1400"]);
      await c.query("update receipt_lines set bags_received = 10 where id = $1", [l.id]);
      await c.query("select post_receipt($1)", [draft]);
      expect(await stock(c, w, w.dairy)).toBe(10);
      expect(await errorOf(c, "select correct_receipt($1, 'again')", [rec])).toMatch(/already undone/);

      await as(c, w.clerk.id);
      await c.query("select post_counter_sale($1, $2::jsonb, null, 'cash')", [w.mog, lines([w.dairy, 1])]);
      await as(c, w.store.id);
      expect(await errorOf(c, "select correct_receipt($1, 'x')", [draft])).toMatch(/already sold/);
    }));
});

describe("expense receipt photo", () => {
  it("only a path for this branch and expense is accepted", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.clerk.id);
      const id = (await one<{ id: string }>(c, "insert into expenses (branch_id, category, amount_minor, currency) values ($1, 'Fuel', 3000, 'USD') returning id", [w.mog])).id;
      await c.query("select set_expense_photo($1, $2)", [id, `${w.mog}/${id}.jpg`]);
      expect((await one<{ p: string }>(c, "select receipt_photo_path p from expenses where id = $1", [id])).p).toBe(`${w.mog}/${id}.jpg`);
      expect(await errorOf(c, "select set_expense_photo($1, $2)", [id, `${w.thr}/${id}.jpg`])).toMatch(/bad photo path/);
      expect(await errorOf(c, "select set_expense_photo($1, $2)", [id, `${w.mog}/../x.jpg`])).toMatch(/bad photo path/);
      await as(c, w.clerk2.id);
      expect(await errorOf(c, "select set_expense_photo($1, null)", [id])).toMatch(/only the owner/);
      await as(c, w.owner.id);
      await c.query("select cancel_expense($1, 'typed twice')", [id]);
      expect(await errorOf(c, "select set_expense_photo($1, null)", [id])).toMatch(/cancelled/);
    }));
});
