import { describe, expect, it } from "vitest";
import { all, as, asAdmin, inTx, one } from "./helpers";
import { makeWorld, user } from "./world";

describe("selling in Kenya (mill branch)", () => {
  it("a counter sale at Ngong takes stock from Ngong lots and invoices in KES", async () => {
    await inTx(async (c) => {
      const w = await makeWorld(c);
      await asAdmin(c);
      await c.query("update branches set is_active = true where id = $1", [w.ngo]);
      await c.query("insert into product_prices (product_id, branch_id, price_minor, currency, valid_from) values ($1,$2,320000,'KES', now() - interval '1 day')", [w.dairy, w.ngo]);
      const ngoClerk = await user(c, { role: "sales_clerk", branch: w.ngo, name: "Clerk NGO" });
      await as(c, w.owner.id);
      const r = (await one<{ id: string }>(c, "insert into receipts (branch_id) values ($1) returning id", [w.ngo])).id;
      await c.query("insert into receipt_lines (receipt_id, branch_id, product_id, bags_expected, bags_received, cost_per_bag_minor, currency) values ($1,$2,$3,20,20,250000,'KES')", [r, w.ngo, w.dairy]);
      await c.query("select post_receipt($1)", [r]);

      await as(c, ngoClerk.id);
      const sale = (await one<{ r: { order_id: string } }>(c, "select post_counter_sale($1, $2::jsonb, null, 'mobile_money') r",
        [w.ngo, JSON.stringify([{ product_id: w.dairy, bags: 3 }])])).r;
      const inv = await one<{ number: string; currency: string; total_minor: string }>(c,
        "select number, currency, total_minor from invoices where order_id = $1", [sale.order_id]);
      expect(inv.number).toMatch(/^INV-NGO-\d{4}-0001$/);
      expect(inv.currency).toBe("KES");
      expect(Number(inv.total_minor)).toBe(960000);
      const s = await one<{ bags: number }>(c, "select bags from stock_by_product where branch_id = $1 and product_id = $2", [w.ngo, w.dairy]);
      expect(s.bags).toBe(17);
      // Mogadishu staff do not see Ngong's sales
      await as(c, w.clerk.id);
      expect(await all(c, "select id from orders where branch_id = $1", [w.ngo])).toHaveLength(0);
    });
  });
});
