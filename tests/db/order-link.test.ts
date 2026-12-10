import { describe, expect, it } from "vitest";
import { as, asAdmin, asService, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive } from "./world";

const lines = (...l: [string, number][]) => JSON.stringify(l.map(([product_id, bags]) => ({ product_id, bags })));

describe("order link (phase 3)", () => {
  it("a token returns only its own order and never stock quantities or cost prices", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 137, cost: 1777 }, { product: w.layers, bags: 5 }]);
      await as(c, w.clerk.id);
      const t1 = (await one<{ t: string }>(c, "select create_order_link($1) t", [w.mog])).t;
      const t2 = (await one<{ t: string }>(c, "select create_order_link($1) t", [w.mog])).t;
      expect(t1).toMatch(/^[0-9a-f]{64}$/);

      await asService(c);
      const open = (await one<{ j: Record<string, unknown> }>(c, "select public_order_link($1) j", [t1])).j;
      expect(open.state).toBe("open");
      const text = JSON.stringify(open);
      expect(text).not.toMatch(/\b137\b/);    // stock quantity
      expect(text).not.toMatch(/(?<![0-9a-f-])1777(?![0-9a-f-])/i); // cost price (not inside a random id)
      expect(text).not.toMatch(/"bags"|cost|lot/);
      const prods = open.products as { id: string; stock: string; price_minor: number }[];
      expect(prods.find((p) => p.id === w.dairy)).toMatchObject({ stock: "in", price_minor: 2500 });
      expect(prods.find((p) => p.id === w.layers)?.stock).toBe("low");

      await c.query("select public_submit_order($1, 'Hodan', '+252 61 222 3333', $2::jsonb)", [t1, lines([w.dairy, 3])]);
      await c.query("select public_submit_order($1, 'Other Farmer', '+252 61 999 9999', $2::jsonb)", [t2, lines([w.layers, 1])]);

      const v1 = (await one<{ j: { state: string; order: { customer_name: string; total_minor: number; lines: unknown[] } } }>(c,
        "select public_order_link($1) j", [t1])).j;
      expect(v1.state).toBe("ordered");
      expect(v1.order.customer_name).toBe("Hodan");
      expect(v1.order.total_minor).toBe(7500);
      expect(v1.order.lines).toHaveLength(1);
      expect(JSON.stringify(v1)).not.toContain("Other Farmer");

      // the order belongs to the clerk who shared the link
      await asAdmin(c);
      const o = await one<{ channel: string; sold_by_staff_id: string; status: string }>(c,
        "select o.* from orders o join order_links l on l.order_id = o.id where l.token = $1", [t1]);
      expect(o).toMatchObject({ channel: "link", sold_by_staff_id: w.clerk.staffId, status: "new" });
    }));

  it("an expired token returns nothing about the order; an unknown token returns null", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await as(c, w.clerk.id);
      const t = (await one<{ t: string }>(c, "select create_order_link($1) t", [w.mog])).t;
      await asService(c);
      await c.query("select public_submit_order($1, 'Hodan', '0612223333', $2::jsonb)", [t, lines([w.dairy, 2])]);
      await asAdmin(c);
      await c.query("update order_links set expires_at = now() - interval '1 minute' where token = $1", [t]);
      await asService(c);
      const j = (await one<{ j: Record<string, unknown> }>(c, "select public_order_link($1) j", [t])).j;
      expect(j.state).toBe("expired");
      expect(j.order).toBeUndefined();
      expect(j.products).toBeUndefined();
      expect((await one<{ j: unknown }>(c, "select public_order_link($1) j", ["f".repeat(64)])).j).toBeNull();
      expect((await one<{ j: unknown }>(c, "select public_order_link($1) j", ["short"])).j).toBeNull();
      expect(await errorOf(c, "select public_submit_order($1, 'X', '1', $2::jsonb)", [t, lines([w.dairy, 1])])).toMatch(/expired/);
    }));

  it("a link creates at most one order, and nobody else can call the public functions", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await as(c, w.clerk.id);
      const t = (await one<{ t: string }>(c, "select create_order_link($1) t", [w.mog])).t;
      await asService(c);
      await c.query("select public_submit_order($1, 'Hodan', '0612223333', $2::jsonb)", [t, lines([w.dairy, 2])]);
      expect(await errorOf(c, "select public_submit_order($1, 'Hodan', '0612223333', $2::jsonb)", [t, lines([w.dairy, 2])]))
        .toMatch(/already been used/);
      await asAdmin(c);
      expect(Number((await one<{ n: string }>(c, "select count(*) n from orders where channel = 'link'")).n)).toBe(1);
      for (const who of [null, w.clerk.id]) {
        await as(c, who);
        expect(await errorOf(c, "select public_order_link($1)", [t])).toMatch(/permission denied/);
      }
    }));

  it("rate limit blocks after the maximum in the window", () =>
    inTx(async (c) => {
      await asService(c);
      const results: boolean[] = [];
      for (let i = 0; i < 4; i++) results.push((await one<{ ok: boolean }>(c, "select rate_limit_hit('ip:1', 3, 60) ok")).ok);
      expect(results).toEqual([true, true, true, false]);
    }));
});

describe("status link for phone and counter orders", () => {
  it("returns one link per order, readable by the customer", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await as(c, w.clerk.id);
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm A') id", [w.mog])).id;
      const ord = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb) id", [w.mog, cust, lines([w.dairy, 2])])).id;
      const t1 = (await one<{ t: string }>(c, "select order_status_link($1) t", [ord])).t;
      const t2 = (await one<{ t: string }>(c, "select order_status_link($1) t", [ord])).t;
      expect(t1).toBe(t2);
      await asService(c);
      const j = (await one<{ j: { state: string; order: { customer_name: string } } }>(c, "select public_order_link($1) j", [t1])).j;
      expect(j.state).toBe("ordered");
      expect(j.order.customer_name).toBe("Farm A");
      await as(c, w.thrClerk.id);
      expect(await errorOf(c, "select order_status_link($1)", [ord])).toMatch(/not allowed/);
    }));
});
