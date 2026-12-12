import { describe, expect, it } from "vitest";
import type pg from "pg";
import { as, asAdmin, asService, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive, type World } from "./world";

const lines = (...l: [string, number][]) => JSON.stringify(l.map(([product_id, bags]) => ({ product_id, bags })));
type Last = { number: string; lines: { product_id: string; bags: number }[] } | null;
type Account = {
  currency: string; balance_minor: number; credit_limit_minor: number | null; available_minor: number | null;
  invoices: { number: string; open_minor: number; due_on: string }[]; payments: { number: string; amount_minor: number }[];
} | null;

/** A customer with a trusted page (staff made it). */
async function customerWithPage(c: pg.PoolClient, w: World, name: string, limit: number | null = null) {
  await as(c, w.clerk.id);
  const id = (await one<{ id: string }>(c, "select create_customer($1, $2, null, null, $3) as id", [w.mog, name, limit])).id;
  const token = (await one<{ t: string }>(c, "select make_customer_page($1) t", [id])).t;
  return { id, token };
}

describe("order again on the customer's page", () => {
  it("returns only the customer's own last order; another token sees its own or nothing", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 100 }, { product: w.layers, bags: 100 }]);
      const a = await customerWithPage(c, w, "Farm A");
      const b = await customerWithPage(c, w, "Farm B");
      await asService(c);
      expect((await one<{ r: Last }>(c, "select public_customer_last_order($1) r", [a.token])).r).toBeNull();

      await c.query("select public_customer_order($1, $2::jsonb, null)", [a.token, lines([w.dairy, 3])]);
      await c.query("select public_customer_order($1, $2::jsonb, null)", [a.token, lines([w.dairy, 5], [w.layers, 2])]);
      await c.query("select public_customer_order($1, $2::jsonb, null)", [b.token, lines([w.layers, 9])]);

      const lastA = (await one<{ r: Last }>(c, "select public_customer_last_order($1) r", [a.token])).r!;
      expect(lastA.lines.sort((x, y) => x.bags - y.bags)).toEqual([{ product_id: w.layers, bags: 2 }, { product_id: w.dairy, bags: 5 }]);
      const lastB = (await one<{ r: Last }>(c, "select public_customer_last_order($1) r", [b.token])).r!;
      expect(lastB.lines).toEqual([{ product_id: w.layers, bags: 9 }]);
      expect(lastB.number).not.toBe(lastA.number);
      // nothing about stock or cost
      expect(JSON.stringify(lastA)).not.toMatch(/cost|available|stock|price/);
      // unknown or short tokens see nothing
      expect((await one<{ r: Last }>(c, "select public_customer_last_order($1) r", ["x".repeat(48)])).r).toBeNull();
      expect((await one<{ r: Last }>(c, "select public_customer_last_order('short') r")).r).toBeNull();

      // ordering again makes a NEW order with status new, at today's price
      await asAdmin(c);
      await c.query("insert into product_prices (product_id, branch_id, price_minor, currency, valid_from) values ($1, $2, 2600, 'USD', now())", [w.dairy, w.mog]);
      await asService(c);
      const again = lastA.lines.map((l) => ({ ...l, bags: l.product_id === w.dairy ? 6 : l.bags }));
      const link = (await one<{ t: string }>(c, "select public_customer_order($1, $2::jsonb, null) t", [a.token, JSON.stringify(again)])).t;
      await asAdmin(c);
      const o = await one<{ status: string; n: number; price: string; cust: string }>(c,
        `select o.status, (select count(*)::int from orders where customer_id = o.customer_id) n,
                (select unit_price_minor from order_lines where order_id = o.id and product_id = $2) price, o.customer_id cust
           from orders o join order_links l on l.order_id = o.id where l.token = $1`, [link, w.dairy]);
      expect(o).toMatchObject({ status: "new", n: 3, price: "2600", cust: a.id });
    }));

  it("skips cancelled orders and a self-made page sees only orders made on it", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 50 }]);
      await asService(c);
      const token = (await one<{ r: { token: string } }>(c, "select public_register_customer('MOG', 'Self', '0615559001', null) r")).r.token;
      // a web shop order from the same number joins the customer but is not "made on the page"
      await c.query("select public_shop_order('MOG', null, 'Self', '0615559001', $1::jsonb, null)", [lines([w.dairy, 7])]);
      expect((await one<{ r: Last }>(c, "select public_customer_last_order($1) r", [token])).r).toBeNull();
      await c.query("select public_customer_order($1, $2::jsonb, null)", [token, lines([w.dairy, 2])]);
      expect((await one<{ r: Last }>(c, "select public_customer_last_order($1) r", [token])).r!.lines).toEqual([{ product_id: w.dairy, bags: 2 }]);
      await asAdmin(c);
      await c.query("update orders set status = 'cancelled' where id = (select o.id from orders o join order_links l on l.order_id = o.id where l.from_customer_page)");
      await asService(c);
      expect((await one<{ r: Last }>(c, "select public_customer_last_order($1) r", [token])).r).toBeNull();
    }));

  it("is rate limited per page link and closed to logged-in and anonymous users", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      const a = await customerWithPage(c, w, "Farm L");
      await asAdmin(c);
      await c.query("insert into rate_limit_hits (key) select 'cust-again:' || $1 from generate_series(1, 120)", [a.token]);
      await asService(c);
      await c.query("select public_customer_order($1, $2::jsonb, null)", [a.token, lines([w.dairy, 1])]).catch(() => null);
      expect((await one<{ r: Last }>(c, "select public_customer_last_order($1) r", [a.token])).r).toBeNull();
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select public_customer_last_order($1)", [a.token])).toMatch(/permission/);
      await as(c, null);
      expect(await errorOf(c, "select public_customer_last_order($1)", [a.token])).toMatch(/permission/);
    }));
});

describe("reseller money view on the customer's page", () => {
  it("shows balance, credit limit, open invoices and payments of that customer only", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 100 }]);
      const a = await customerWithPage(c, w, "Agrovet A", 50000);
      const b = await customerWithPage(c, w, "Agrovet B", 90000);
      // not a reseller yet: nothing
      await asService(c);
      expect((await one<{ r: Account }>(c, "select public_customer_account($1) r", [a.token])).r).toBeNull();

      await as(c, w.clerk.id);
      await c.query("update customers set is_reseller = true where id in ($1, $2)", [a.id, b.id]);
      const sa = (await one<{ r: { order_id: string } }>(c, "select post_counter_sale($1, $2::jsonb, $3, null) r", [w.mog, lines([w.dairy, 4]), a.id])).r;
      await c.query("select post_counter_sale($1, $2::jsonb, $3, null) r", [w.mog, lines([w.dairy, 8]), b.id]);
      const inv = (await one<{ id: string; number: string }>(c, "select id, number from invoices where order_id = $1", [sa.order_id]));
      // the counter sale paid in full; a second invoice for A stays partly open
      await c.query("select set_invoice_terms($1, 14)", [inv.id]).catch(() => null);
      const sa2 = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb, null) id", [w.mog, a.id, lines([w.dairy, 2])])).id;
      await c.query("select confirm_order($1)", [sa2]);
      await c.query("select post_dispatch($1, null, null, null, null)", [sa2]);
      const inv2 = await one<{ id: string; number: string }>(c, "select id, number from invoices where order_id = $1", [sa2]);
      await c.query("select record_payment($1, 1000, 'cash', $2)", [a.id, inv2.id]);

      await asService(c);
      const acc = (await one<{ r: Account }>(c, "select public_customer_account($1) r", [a.token])).r!;
      expect(acc.currency).toBe("USD");
      expect(Number(acc.credit_limit_minor)).toBe(50000);
      expect(acc.invoices.map((i) => i.number)).toContain(inv2.number);
      const open2 = acc.invoices.find((i) => i.number === inv2.number)!;
      expect(Number(open2.open_minor)).toBe(4000);
      expect(Number(acc.balance_minor)).toBe(acc.invoices.reduce((s, i) => s + Number(i.open_minor), 0));
      expect(Number(acc.available_minor)).toBe(50000 - Number(acc.balance_minor));
      expect(acc.payments.some((p) => Number(p.amount_minor) === 1000)).toBe(true);
      // nothing of customer B
      const bInv = await one<{ n: string }>(c, "select string_agg(number, ',') n from invoices where customer_id = $1", [b.id]);
      for (const n of bInv.n.split(",")) expect(JSON.stringify(acc)).not.toContain(n);
      expect(JSON.stringify(acc)).not.toMatch(/Agrovet B|cost/);
    }));

  it("an untrusted (self-made) page never shows money, and only sellers set the reseller flag", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await asService(c);
      const token = (await one<{ r: { token: string } }>(c, "select public_register_customer('MOG', 'Self agro', '0615559002', null) r")).r.token;
      await asAdmin(c);
      const id = (await one<{ id: string }>(c, "select customer_id id from customer_pages where token = $1", [token])).id;
      await as(c, w.clerk.id);
      await c.query("update customers set is_reseller = true where id = $1", [id]);
      await asService(c);
      expect((await one<{ r: Account }>(c, "select public_customer_account($1) r", [token])).r).toBeNull();
      // storekeeper and another branch cannot set the flag
      const a = await customerWithPage(c, w, "Agro C");
      await as(c, w.store.id);
      await errorOf(c, "update customers set is_reseller = true where id = $1", [a.id]);
      await as(c, w.thrClerk.id);
      await errorOf(c, "update customers set is_reseller = true where id = $1", [a.id]);
      await asAdmin(c);
      expect((await one<{ r: boolean }>(c, "select is_reseller r from customers where id = $1", [a.id])).r).toBe(false);
      // flag changes are audited by the customers trigger
      await as(c, w.owner.id);
      await c.query("update customers set is_reseller = true where id = $1", [a.id]);
      await asAdmin(c);
      expect((await one<{ n: number }>(c,
        "select count(*)::int n from audit_log where table_name = 'customers' and row_id = $1 and (new ->> 'is_reseller')::boolean", [a.id])).n).toBe(1);
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select public_customer_account($1)", [a.token])).toMatch(/permission/);
    }));
});

describe("quote view link and follow-up", () => {
  async function quote(c: pg.PoolClient, w: World) {
    await as(c, w.clerk.id);
    const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Quote farm', null, null, null) as id", [w.mog])).id;
    const q = (await one<{ id: string }>(c, "select create_quote($1, $2, $3::jsonb, current_date + 7, 'test') id",
      [w.mog, cust, JSON.stringify([{ product_id: w.dairy, bags: 10, unit_price_minor: 2300 }])])).id;
    const token = (await one<{ t: string }>(c, "select quote_view_link($1) t", [q])).t;
    return { q, token, cust };
  }

  it("counts opens, shows that one quote only, and the link stays the same", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      const { q, token } = await quote(c, w);
      expect(token.length).toBeGreaterThanOrEqual(40);
      expect((await one<{ t: string }>(c, "select quote_view_link($1) t", [q])).t).toBe(token);
      expect(await one(c, "select open_count, first_opened_at from quote_views where quote_id = $1", [q])).toEqual({ open_count: 0, first_opened_at: null });

      await asService(c);
      const v = (await one<{ r: { number: string; total_minor: number; lines: unknown[] } }>(c, "select public_quote_view($1) r", [token])).r;
      expect(v.number).toMatch(/^QUO-/);
      expect(Number(v.total_minor)).toBe(23000);
      expect(v.lines).toHaveLength(1);
      expect(JSON.stringify(v)).not.toMatch(/list_price|cost|available|stock|phone_number|customer_id/);
      await c.query("select public_quote_view($1)", [token]);
      await as(c, w.clerk.id);
      const seen = await one<{ open_count: number; first: boolean; last: boolean }>(c,
        "select open_count, first_opened_at is not null first, last_opened_at >= first_opened_at last from quote_views where quote_id = $1", [q]);
      expect(seen).toEqual({ open_count: 2, first: true, last: true });

      await asService(c);
      expect((await one<{ r: unknown }>(c, "select public_quote_view($1) r", ["0".repeat(48)])).r).toBeNull();
      // an expired link shows nothing
      await asAdmin(c);
      await c.query("update quote_views set expires_at = now() - interval '1 minute' where quote_id = $1", [q]);
      await asService(c);
      expect((await one<{ r: unknown }>(c, "select public_quote_view($1) r", [token])).r).toBeNull();
    }));

  it("is rate limited per link; only sellers of the branch make links or read opens", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      const { q, token } = await quote(c, w);
      await asService(c);
      for (let i = 0; i < 60; i++) await c.query("select public_quote_view($1)", [token]);
      expect((await one<{ r: unknown }>(c, "select public_quote_view($1) r", [token])).r).toBeNull();
      await asAdmin(c);
      expect((await one<{ n: number }>(c, "select open_count n from quote_views where quote_id = $1", [q])).n).toBe(60);

      await as(c, w.store.id);
      expect(await errorOf(c, "select quote_view_link($1)", [q])).toMatch(/not allowed|permission/);
      expect((await one<{ n: number }>(c, "select count(*)::int n from quote_views")).n).toBe(0);
      await as(c, w.thrClerk.id);
      expect(await errorOf(c, "select quote_view_link($1)", [q])).toMatch(/not allowed|permission/);
      expect((await one<{ n: number }>(c, "select count(*)::int n from quote_views")).n).toBe(0);
      await as(c, w.clerk.id);
      expect(await errorOf(c, "update quote_views set open_count = 0 where quote_id = $1", [q])).toMatch(/permission/);
      expect(await errorOf(c, "select public_quote_view($1)", [token])).toMatch(/permission/);
      await as(c, null);
      expect(await errorOf(c, "select public_quote_view($1)", [token])).toMatch(/permission/);
      // a cancelled quote gets no link and shows nothing
      await as(c, w.clerk.id);
      await c.query("select cancel_quote($1)", [q]);
      expect(await errorOf(c, "select quote_view_link($1)", [q])).toMatch(/cancelled/);
    }));
});
