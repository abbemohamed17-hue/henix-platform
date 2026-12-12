import { describe, expect, it } from "vitest";
import { as, asService, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive } from "./world";

const line = (product_id: string, bags: number, unit_price_minor?: number) => ({ product_id, bags, unit_price_minor });

describe("discounts when selling", () => {
  it("counter sale at a lower price invoices the discounted price and keeps the list price", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await as(c, w.clerk.id);
      const sale = (await one<{ r: { order_id: string; total_minor: number } }>(c,
        "select post_counter_sale($1, $2::jsonb, null, 'cash') r", [w.mog, JSON.stringify([line(w.dairy, 4, 2300)])])).r;
      expect(Number(sale.total_minor)).toBe(9200);
      const l = await one<{ unit_price_minor: string; list_price_minor: string }>(c,
        "select unit_price_minor, list_price_minor from order_lines where order_id = $1", [sale.order_id]);
      expect([Number(l.unit_price_minor), Number(l.list_price_minor)]).toEqual([2300, 2500]);
    }));

  it("a price above the list price is refused", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select post_counter_sale($1, $2::jsonb, null, 'cash')", [w.mog, JSON.stringify([line(w.dairy, 1, 9999)])])).toMatch(/above the list price/);
    }));

  it("a customer on a link cannot set a price; staff can discount the order before dispatch, not the storekeeper", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.clerk.id);
      const t = (await one<{ t: string }>(c, "select create_order_link($1) t", [w.mog])).t;
      await asService(c);
      await c.query("select public_submit_order($1, 'Hodan', '0612223333', $2::jsonb)", [t, JSON.stringify([line(w.dairy, 2, 1)])]);
      await as(c, w.clerk.id);
      const l = await one<{ id: string; unit_price_minor: string }>(c,
        "select ol.id, ol.unit_price_minor from order_lines ol join orders o on o.id = ol.order_id where o.channel = 'link'");
      expect(Number(l.unit_price_minor)).toBe(2500);
      await c.query("select set_line_price($1, 2200)", [l.id]);
      expect(Number((await one<{ p: string }>(c, "select unit_price_minor p from order_lines where id = $1", [l.id])).p)).toBe(2200);
      expect(await errorOf(c, "select set_line_price($1, 2600)", [l.id])).toMatch(/above the list price/);
      await as(c, w.store.id);
      expect(await errorOf(c, "select set_line_price($1, 2000)", [l.id])).toMatch(/./);
    }));
});
