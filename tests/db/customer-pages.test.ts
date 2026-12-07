import { describe, expect, it } from "vitest";
import { as, asAdmin, asService, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive } from "./world";

const lines = (...l: [string, number][]) => JSON.stringify(l.map(([product_id, bags]) => ({ product_id, bags })));
type Page = { customer: { name: string }; branch: { whatsapp: string | null }; products: unknown[];
  orders: { number: string; status: string; link: string | null }[] };

describe("customer pages and WhatsApp sign-up", () => {
  it("normalizes phone numbers the same way as the app", () =>
    inTx(async (c) => {
      const r = await one<{ a: string; b: string; c: string; d: string | null }>(c,
        "select normalize_phone('0612 345 678') a, normalize_phone('00252612345678') b, normalize_phone('+252 61-234-5678') c, normalize_phone(' ') d");
      expect(r).toEqual({ a: "+252612345678", b: "+252612345678", c: "+252612345678", d: null });
    }));

  it("a new number signs up and gets a private page; a known number never sees the page", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 40 }]);
      await asAdmin(c);
      await c.query("insert into customers (branch_id, name, phone) values ($1, 'Old Customer', '+252615550001')", [w.mog]);
      await asService(c);
      const fresh = (await one<{ r: { status: string; token: string } }>(c,
        "select public_register_customer('mog', 'Hodan Farm', '0615 550 002', 'Hodan') r")).r;
      expect(fresh.status).toBe("new");
      expect(fresh.token.length).toBeGreaterThanOrEqual(40);
      const known = (await one<{ r: { status: string; token?: string } }>(c,
        "select public_register_customer('MOG', 'Someone', '0615550001', null) r")).r;
      expect(known).toEqual({ status: "known" });
      await asAdmin(c);
      expect((await one<{ n: number }>(c, "select count(*)::int n from customers where link_requested_at is not null")).n).toBe(1);

      await asService(c);
      const page = (await one<{ p: Page }>(c, "select public_customer_page($1) p", [fresh.token])).p;
      expect(page.customer.name).toBe("Hodan Farm");
      expect(page.orders).toEqual([]);
      expect(JSON.stringify(page)).not.toMatch(/Old Customer|cost|available_bags/);
      expect((await one<{ p: unknown }>(c, "select public_customer_page('short') p")).p).toBeNull();
      expect(await errorOf(c, "select public_register_customer('MOG', '', '0615550009', null)")).toMatch(/name/);
      expect(await errorOf(c, "select public_register_customer('MOG', 'X', '12', null)")).toMatch(/WhatsApp/);
    }));

  it("an order from the page lands as a new order for that customer and takes stock only on dispatch", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 40 }]);
      await asService(c);
      const token = (await one<{ r: { token: string } }>(c, "select public_register_customer('MOG', 'Asha', '0615550003', null) r")).r.token;
      const link = (await one<{ t: string }>(c, "select public_customer_order($1, $2::jsonb, 'after 2 pm') t", [token, lines([w.dairy, 2])])).t;
      await asAdmin(c);
      const o = await one<{ status: string; channel: string; name: string; note: string; moves: number }>(c,
        `select o.status, o.channel, cu.name, o.note,
                (select count(*)::int from stock_moves m where m.ref_table = 'dispatches') moves
           from orders o join order_links l on l.order_id = o.id join customers cu on cu.id = o.customer_id where l.token = $1`, [link]);
      expect(o).toMatchObject({ status: "new", channel: "link", name: "Asha", moves: 0 });
      expect(o.note).toMatch(/Customer page order: after 2 pm/);
      await asService(c);
      const page = (await one<{ p: Page }>(c, "select public_customer_page($1) p", [token])).p;
      expect(page.orders).toHaveLength(1);
      expect(page.orders[0].link).toBe(link);
      // a web shop order with the same number in another format joins the same customer
      await c.query("select public_shop_order('MOG', null, 'Asha again', '+252 615 550 003', $1::jsonb, null)", [lines([w.dairy, 1])]);
      expect(((await one<{ p: Page }>(c, "select public_customer_page($1) p", [token])).p).orders).toHaveLength(2);
      expect(await errorOf(c, "select public_customer_order('x', $1::jsonb, null)", [lines([w.dairy, 1])])).toMatch(/expired/);
    }));

  it("only sellers of the branch make page links or confirm WhatsApp; public functions are closed", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await asAdmin(c);
      const cust = (await one<{ id: string }>(c, "insert into customers (branch_id, name, phone) values ($1, 'C', '0615550004') returning id", [w.mog])).id;
      await as(c, w.clerk.id);
      const t1 = (await one<{ t: string }>(c, "select make_customer_page($1) t", [cust])).t;
      expect((await one<{ t: string }>(c, "select make_customer_page($1) t", [cust])).t).toBe(t1);
      expect((await one<{ t: string }>(c, "select make_customer_page($1, true) t", [cust])).t).not.toBe(t1);
      await c.query("select confirm_customer_whatsapp($1, true)", [cust]);
      await as(c, w.store.id);
      expect(await errorOf(c, "select make_customer_page($1)", [cust])).toMatch(/not allowed|permission/);
      await as(c, w.thrClerk.id);
      expect(await errorOf(c, "select confirm_customer_whatsapp($1, false)", [cust])).toMatch(/not allowed|permission/);
      await as(c, null);
      expect(await errorOf(c, "select public_register_customer('MOG', 'x', '0615550005', null)")).toMatch(/permission/);
      expect(await errorOf(c, "select public_customer_page('x')")).toMatch(/permission/);
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select public_customer_order('x', '[]'::jsonb, null)")).toMatch(/permission/);
    }));

  it("branch contact hides WhatsApp when the button is switched off", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await asAdmin(c);
      await c.query("update branches set whatsapp_number = '+252610000000', address = 'Bakaara', whatsapp_enabled = false where id = $1", [w.mog]);
      await asService(c);
      const b = (await one<{ b: { whatsapp: string | null; address: string } }>(c, "select public_branch_contact('mog') b")).b;
      expect(b).toMatchObject({ whatsapp: null, address: "Bakaara" });
      await as(c, w.clerk.id);
      await errorOf(c, "update branches set address = 'x' where id = $1", [w.mog]); // refused or 0 rows
      await asAdmin(c);
      expect((await one<{ a: string }>(c, "select address a from branches where id = $1", [w.mog])).a).toBe("Bakaara");
    }));
});
