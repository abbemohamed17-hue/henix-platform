import { describe, expect, it } from "vitest";
import { all, as, asAdmin, asService, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive } from "./world";

type Item = { kind: string; status: string; subject: string; from_name: string | null; from_phone: string | null; body: string | null };
const items = (c: Parameters<typeof one>[0]) =>
  all<Item>(c, "select kind, status, subject, from_name, from_phone, body from inbox_items order by created_at, kind");

describe("inbox: every request from outside in one list", () => {
  it("web shop order, sign-up and page request land in the inbox and close themselves when handled", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 40 }]);
      await asService(c);
      await c.query("select public_shop_order('MOG', '', 'Shop Buyer', '0615550010', $1::jsonb, 'Pickup')",
        [JSON.stringify([{ product_id: w.dairy, bags: 2 }])]);
      await c.query("select public_register_customer('MOG', 'Hodan Farm', '0615550002', 'Hodan')");
      await c.query("select public_register_customer('MOG', 'Hodan Again', '0615550002', null)"); // known number
      await c.query("select public_inbox_message('mog', 'price', 'Ali', '0615550011', null, 'Price for 100 bags?')");

      await as(c, w.owner.id);
      const got = await items(c);
      expect(got.map((i) => i.kind).sort()).toEqual(["enquiry", "order", "page_request", "signup"]);
      expect(got.every((i) => i.status === "new")).toBe(true);
      expect(got.find((i) => i.kind === "enquiry")).toMatchObject({ subject: "Price question", from_phone: "+252615550011", body: "Price for 100 bags?" });

      // staff confirm the order -> its inbox row is done
      const order = await one<{ id: string }>(c, "select order_id id from inbox_items where kind = 'order'");
      await as(c, w.clerk.id);
      await c.query("select confirm_order($1)", [order.id]);
      // staff send the page -> the page request is done
      const cust = await one<{ id: string }>(c, "select customer_id id from inbox_items where kind = 'page_request'");
      await c.query("select close_page_request($1)", [cust.id]);
      await as(c, w.owner.id);
      const after = await items(c);
      expect(after.find((i) => i.kind === "order")?.status).toBe("done");
      expect(after.find((i) => i.kind === "page_request")?.status).toBe("done");
    }));

  it("staff-made orders and counter sales are not inbox items", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 40 }]);
      await asAdmin(c);
      const cu = await one<{ id: string }>(c, "insert into customers (branch_id, name, phone) values ($1, 'Known', '+252615550020') returning id", [w.mog]);
      await as(c, w.clerk.id);
      await c.query("select create_order($1, $2, 'whatsapp', $3::jsonb, null, null)",
        [w.mog, cu.id, JSON.stringify([{ product_id: w.dairy, bags: 1 }])]);
      expect((await one<{ n: number }>(c, "select count(*)::int n from inbox_items")).n).toBe(0);
    }));

  it("email: owner only, Message-ID stored once; contact form checks its input", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await asService(c);
      expect((await one<{ r: boolean }>(c, "select inbox_receive_email('MOG', 'Asha', 'Asha@Farm.so', 'Need 50 bags', 'Hello', '<m1@x>') r")).r).toBe(true);
      expect((await one<{ r: boolean }>(c, "select inbox_receive_email('MOG', 'Asha', 'asha@farm.so', 'Need 50 bags', 'Hello', '<m1@x>') r")).r).toBe(false);
      await c.query("select public_inbox_message('MOG', 'support', 'Omar', null, 'omar@mail.so', 'Bag was torn')");
      expect(await errorOf(c, "select public_inbox_message('MOG', 'price', 'X', null, null, 'hi')")).toMatch(/WhatsApp/);
      expect(await errorOf(c, "select public_inbox_message('MOG', 'price', '', '0615550011', null, 'hi')")).toMatch(/name/);
      expect(await errorOf(c, "select public_inbox_message('MOG', 'price', 'X', null, 'not-an-email', 'hi')")).toMatch(/email/);
      expect(await errorOf(c, "select public_inbox_message('XXX', 'price', 'X', '0615550011', null, 'hi')")).toMatch(/shop not found/);

      await as(c, w.owner.id);
      expect((await items(c)).map((i) => i.kind).sort()).toEqual(["email", "support"]);
      await as(c, w.clerk.id);
      expect((await items(c)).map((i) => i.kind)).toEqual(["support"]);
      const email = await one<{ id: string }>(c, "select id from inbox_items limit 1");
      // the clerk cannot change the email row they cannot see
      await as(c, w.owner.id);
      const mail = await one<{ id: string }>(c, "select id from inbox_items where kind = 'email'");
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select set_inbox_status($1, 'done')", [mail.id])).toMatch(/not allowed/);
      await c.query("select set_inbox_status($1, 'done')", [email.id]);
      expect((await one<{ n: number }>(c, "select mark_inbox_seen($1) n", [w.mog])).n).toBe(0); // email stays new for the owner
      await as(c, w.owner.id);
      expect((await one<{ n: number }>(c, "select mark_inbox_seen($1) n", [w.mog])).n).toBe(1);
    }));

  it("nobody else reads or writes the inbox; another branch sees nothing", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await asService(c);
      await c.query("select public_inbox_message('MOG', 'price', 'Ali', '0615550011', null, 'Price?')");
      for (const u of [w.store.id, w.acctAll.id, w.thrClerk.id, w.inactive.id]) {
        await as(c, u);
        expect((await one<{ n: number }>(c, "select count(*)::int n from inbox_items")).n).toBe(0);
      }
      await as(c, w.owner.id);
      const id = (await one<{ id: string }>(c, "select id from inbox_items")).id;
      expect(await errorOf(c, "update inbox_items set status = 'done' where id = $1", [id])).toMatch(/permission denied/);
      expect(await errorOf(c, "insert into inbox_items (branch_id, kind) values ($1, 'email')", [w.mog])).toMatch(/permission denied/);
      await as(c, w.thrClerk.id);
      expect(await errorOf(c, "select set_inbox_status($1, 'done')", [id])).toMatch(/not allowed/);
      await as(c, null);
      expect(await errorOf(c, "select count(*) from inbox_items")).toMatch(/permission denied/);
      expect(await errorOf(c, "select public_inbox_message('MOG', 'price', 'A', '0615550011', null, 'x')")).toMatch(/permission denied/);
      await as(c, w.owner.id);
      expect(await errorOf(c, "select inbox_receive_email('MOG', 'a', 'a@b.so', 's', 'b', 'id')")).toMatch(/permission denied/);
    }));
});
