import { describe, expect, it } from "vitest";
import { all, as, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive } from "./world";

const lines = (...l: [string, number, number?][]) =>
  JSON.stringify(l.map(([product_id, bags, unit_price_minor]) => ({ product_id, bags, unit_price_minor })));

describe("quotes", () => {
  it("a quote reserves nothing; converting makes one normal order with the offered price", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 20 }]);
      await as(c, w.clerk.id);
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm Q', null, null, null) as id", [w.mog])).id;
      const q = (await one<{ id: string }>(c,
        "select create_quote($1, $2, $3::jsonb, current_date + 14, 'price for 10 bags') id", [w.mog, cust, lines([w.dairy, 10, 2300])])).id;
      const quote = await one<{ number: string; status: string }>(c, "select number, status from quotes where id = $1", [q]);
      expect(quote.number).toMatch(/^QUO-/);
      expect(quote.status).toBe("open");
      // no stock reserved by a quote
      expect(Number((await one<{ r: number }>(c, "select reserved_bags r from stock_available where branch_id = $1 and product_id = $2", [w.mog, w.dairy])).r)).toBe(0);

      expect(await errorOf(c, "select create_quote($1, $2, $3::jsonb, current_date + 7, null)", [w.mog, cust, lines([w.dairy, 1, 9999])])).toMatch(/above the list price/);
      expect(await errorOf(c, "select create_quote($1, $2, $3::jsonb, current_date - 1, null)", [w.mog, cust, lines([w.dairy, 1])])).toMatch(/valid until/);

      const order = (await one<{ id: string }>(c, "select convert_quote($1) id", [q])).id;
      const ol = await all<{ bags: number; unit_price_minor: string }>(c, "select bags, unit_price_minor from order_lines where order_id = $1", [order]);
      expect(ol).toEqual([{ bags: 10, unit_price_minor: "2300" }]);
      expect((await one<{ s: string; o: string }>(c, "select status s, order_id o from quotes where id = $1", [q]))).toEqual({ s: "converted", o: order });
      expect(await errorOf(c, "select convert_quote($1)", [q])).toMatch(/already an order/);
      expect(await errorOf(c, "select cancel_quote($1)", [q])).toMatch(/only an open quote/);
    }));

  it("only owner and sales clerk of the branch see or make quotes; rows are written by functions only", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.clerk.id);
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm R', null, null, null) as id", [w.mog])).id;
      const q = (await one<{ id: string }>(c, "select create_quote($1, $2, $3::jsonb, current_date, null) id", [w.mog, cust, lines([w.dairy, 2])])).id;
      expect(await errorOf(c, "update quotes set note = 'x' where id = $1", [q])).toMatch(/permission/);
      expect(await errorOf(c, "update quote_lines set bags = 1 where quote_id = $1", [q])).toBeTruthy();
      await as(c, w.store.id);
      expect((await all(c, "select id from quotes where id = $1", [q])).length).toBe(0);
      expect(await errorOf(c, "select create_quote($1, $2, $3::jsonb, current_date, null)", [w.mog, cust, lines([w.dairy, 2])])).toBeTruthy();
      await as(c, w.thrClerk.id);
      expect((await all(c, "select id from quotes where id = $1", [q])).length).toBe(0);
      expect(await errorOf(c, "select convert_quote($1)", [q])).toBeTruthy();
      await as(c, w.clerk.id);
      await c.query("select cancel_quote($1)", [q]);
      expect(await errorOf(c, "select convert_quote($1)", [q])).toMatch(/cancelled/);
    }));
});
