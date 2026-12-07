import { describe, expect, it } from "vitest";
import { as, asAdmin, asService, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive } from "./world";

const lines = (...l: [string, number][]) => JSON.stringify(l.map(([product_id, bags]) => ({ product_id, bags })));

describe("public web shop", () => {
  it("shows prices and only in/low/out for stock, never quantities", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 40 }]);
      await asService(c);
      const shop = (await one<{ s: any }>(c, "select public_shop('mog') s")).s; // eslint-disable-line @typescript-eslint/no-explicit-any
      expect(shop.code).toBe("MOG");
      const dairy = shop.products.find((p: { id: string }) => p.id === w.dairy);
      expect(dairy.stock).toBe("in");
      expect(JSON.stringify(shop)).not.toMatch(/"(bags|available_bags|reorder_level_bags|cost[a-z_]*)":|:40[,}]/);
      expect((await one<{ s: unknown }>(c, "select public_shop('NGO') s")).s).toBeNull(); // the mill has no shop
    }));

  it("a shop order lands in Orders as new, credited to the staff member who shared the link", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 40 }]);
      await asAdmin(c);
      const ref = (await one<{ n: string }>(c, "select staff_no n from staff where id = $1", [w.clerk2.staffId])).n;
      await asService(c);
      const token = (await one<{ t: string }>(c, "select public_shop_order('MOG', $1, 'Hodan', '+252 61 555 1234', $2::jsonb, 'Deliver to Hamar Weyne, receiver Ali 615551111') t",
        [ref.toLowerCase(), lines([w.dairy, 3])])).t;
      expect(token.length).toBeGreaterThan(40);
      const o = await one<{ status: string; channel: string; sold_by_staff_id: string; note: string }>(c,
        "select o.* from orders o join order_links l on l.order_id = o.id where l.token = $1", [token]);
      expect(o).toMatchObject({ status: "new", channel: "link", sold_by_staff_id: w.clerk2.staffId });
      expect(o.note).toMatch(/Hamar Weyne/);
      // without a valid ref it still works
      await c.query("select public_shop_order('MOG', 'nobody', 'Asha', '615550000', $1::jsonb, null)", [lines([w.dairy, 1])]);
      expect(await errorOf(c, "select public_shop_order('MOG', null, 'Asha', '615550000', '[]'::jsonb, null)")).toMatch(/empty/);
      expect(await errorOf(c, "select public_shop_order('MOG', null, '', '615550000', $1::jsonb, null)", [lines([w.dairy, 1])])).toMatch(/required/);
    }));

  it("anonymous and logged-in users cannot call the shop functions directly", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, null);
      expect(await errorOf(c, "select public_shop('MOG')")).toMatch(/permission/);
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select public_shop_order('MOG', null, 'x', '1', '[]'::jsonb, null)")).toMatch(/permission/);
    }));
});
