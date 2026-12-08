import { describe, expect, it } from "vitest";
import { all, as, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive } from "./world";

const lines = (...l: [string, number][]) => JSON.stringify(l.map(([product_id, bags]) => ({ product_id, bags })));

describe("changing an order before dispatch", () => {
  it("staff change bags, add and remove products; after dispatch it is refused", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 20 }, { product: w.layers, bags: 20 }]);
      await as(c, w.clerk.id);
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm E', null, null, 1000000) as id", [w.mog])).id;
      const order = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb, null) id", [w.mog, cust, lines([w.dairy, 3])])).id;
      const line = (await one<{ id: string }>(c, "select id from order_lines where order_id = $1", [order])).id;
      await c.query("select set_line_bags($1, 5)", [line]);
      expect(await errorOf(c, "select remove_order_line($1)", [line])).toMatch(/last product/);
      await c.query("select add_order_line($1, $2, 2)", [order, w.layers]);
      await c.query("select add_order_line($1, $2, 1)", [order, w.layers]);
      await c.query("select remove_order_line($1)", [line]);
      const ls = await all<{ product_id: string; bags: number; unit_price_minor: string }>(c, "select product_id, bags, unit_price_minor from order_lines where order_id = $1", [order]);
      expect(ls).toEqual([{ product_id: w.layers, bags: 3, unit_price_minor: "2000" }]);
      expect(await errorOf(c, "select set_line_bags((select id from order_lines where order_id = $1), 0)", [order])).toMatch(/1 or more/);

      await as(c, w.store.id);
      expect(await errorOf(c, "select add_order_line($1, $2, 1)", [order, w.dairy])).toMatch(/not allowed|not found/);

      await as(c, w.clerk.id);
      await c.query("select confirm_order($1)", [order]);
      const l2 = (await one<{ id: string }>(c, "select id from order_lines where order_id = $1", [order])).id;
      // more bags on a confirmed order: back to new, must be confirmed again (stock + credit checks)
      await c.query("select edit_order_line($1, 4, 1900)", [l2]);
      expect((await one<{ s: string }>(c, "select status s from orders where id = $1", [order])).s).toBe("new");
      // a price above the list price saves nothing, not even the bags
      expect(await errorOf(c, "select edit_order_line($1, 9, 99999)", [l2])).toMatch(/above the list price/);
      expect((await one<{ b: number }>(c, "select bags b from order_lines where id = $1", [l2])).b).toBe(4);
      await c.query("select confirm_order($1)", [order]);
      await c.query("select post_dispatch($1, null, null, null, null)", [order]);
      expect(await errorOf(c, "select add_order_line($1, $2, 1)", [order, w.dairy])).toMatch(/already dispatched/);
      expect(await errorOf(c, "select set_line_bags((select id from order_lines where order_id = $1), 1)", [order])).toMatch(/already dispatched/);
    }));
});
