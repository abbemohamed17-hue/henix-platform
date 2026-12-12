// A4 credit block and A3 price lists (migration 0062).
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { all, as, asAdmin, asService, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive, type World } from "./world";

const lines = (...l: [string, number, number?][]) =>
  JSON.stringify(l.map(([product_id, bags, unit_price_minor]) => ({ product_id, bags, unit_price_minor })));

/** Customer with a limit (minor units) or none; dairy = 25.00 a bag. */
async function customer(c: pg.PoolClient, w: World, limit: number | null, name = "Credit Farm") {
  await as(c, w.clerk.id);
  return (await one<{ id: string }>(c, "select create_customer($1, $2, '0611111111', null, $3) id", [w.mog, name, limit])).id;
}

/** A credit sale at the counter (nothing paid), invoice dated `daysAgo` with pay-on-the-spot terms. */
async function creditInvoice(c: pg.PoolClient, w: World, cust: string, bags: number, daysAgo = 0) {
  await as(c, w.clerk.id);
  const r = (await one<{ r: { invoice_id: string; order_id: string } }>(c,
    "select post_counter_sale($1, $2::jsonb, $3, null) r", [w.mog, lines([w.dairy, bags]), cust])).r;
  if (daysAgo) {
    await asAdmin(c);
    await c.query("set local session_replication_role = replica"); // the invoice guard forbids edits; tests move the date
    await c.query("update invoices set issued_on = current_date - $2::int where id = $1", [r.invoice_id, daysAgo]);
    await c.query("set local session_replication_role = origin");
    await as(c, w.clerk.id);
  }
  return r;
}

const state = async (c: pg.PoolClient, cust: string, extra: number) => {
  await asAdmin(c);
  return (await one<{ s: { state: string; reasons: string[]; used_minor: number } }>(c,
    "select _credit_state($1, $2, null) s", [cust, extra])).s;
};

describe("credit block", () => {
  it("warns above 80%, blocks above 100%, counts orders not yet invoiced", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 50 }]);
      const cust = await customer(c, w, 10000); // 100.00
      expect((await state(c, cust, 7500)).state).toBe("ok"); // 75%
      expect((await state(c, cust, 8500)).state).toBe("warn"); // 85%
      expect((await state(c, cust, 10000)).state).toBe("warn"); // exactly 100% is not above the limit
      expect((await state(c, cust, 10100)).state).toBe("block");
      await as(c, w.clerk.id);
      // a staff order of 3 bags (75.00) is open but not invoiced: it counts
      await c.query("select create_order($1, $2, 'whatsapp', $3::jsonb)", [w.mog, cust, lines([w.dairy, 3])]);
      expect(Number((await state(c, cust, 0)).used_minor)).toBe(7500);
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select create_order($1, $2, 'whatsapp', $3::jsonb)", [w.mog, cust, lines([w.dairy, 2])])).toMatch(/credit limit/);
      expect(await errorOf(c, "select create_order($1, $2, 'whatsapp', $3::jsonb)", [w.mog, cust, lines([w.dairy, 1])])).toBeNull();
      // the view the screens read
      const v = await one<{ used_minor: string; credit_limit_minor: string }>(c, "select * from customer_credit where customer_id = $1", [cust]);
      expect([Number(v.used_minor), Number(v.credit_limit_minor)]).toEqual([10000, 10000]);
    }));

  it("a counter sale on credit is blocked over the limit; cash paid in full is never blocked", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 50 }]);
      const cust = await customer(c, w, 5000);
      await creditInvoice(c, w, cust, 2); // 50.00 = the whole limit
      expect(await errorOf(c, "select post_counter_sale($1, $2::jsonb, $3, null)", [w.mog, lines([w.dairy, 1]), cust])).toMatch(/credit limit/);
      // part payment: the unpaid part still goes over
      expect(await errorOf(c, "select post_counter_sale($1, $2::jsonb, $3, 'cash', null, null, $4)", [w.mog, lines([w.dairy, 2]), cust, 2500])).toMatch(/credit limit/);
      // paid in full: goes through, also with an invoice 30 days overdue
      expect(await errorOf(c, "select post_counter_sale($1, $2::jsonb, $3, 'cash')", [w.mog, lines([w.dairy, 4]), cust])).toBeNull();
      const cust2 = await customer(c, w, 100000, "Late Farm");
      await creditInvoice(c, w, cust2, 1, 30);
      expect(await errorOf(c, "select post_counter_sale($1, $2::jsonb, $3, 'mobile_money')", [w.mog, lines([w.dairy, 2]), cust2])).toBeNull();
    }));

  it("an invoice more than 15 days overdue blocks credit; without a limit it only warns", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 50 }]);
      const limited = await customer(c, w, 1000000, "Limited");
      const free = await customer(c, w, null, "No limit");
      await creditInvoice(c, w, limited, 1, 15); // 15 days: not more than 15
      expect((await state(c, limited, 100)).state).toBe("ok");
      await creditInvoice(c, w, limited, 1, 16);
      const s = await state(c, limited, 100);
      expect([s.state, s.reasons]).toEqual(["block", ["overdue"]]);
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select create_order($1, $2, 'whatsapp', $3::jsonb)", [w.mog, limited, lines([w.dairy, 1])])).toMatch(/15 days overdue/);
      await creditInvoice(c, w, free, 1, 40);
      expect((await state(c, free, 100)).state).toBe("warn");
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select create_order($1, $2, 'whatsapp', $3::jsonb)", [w.mog, free, lines([w.dairy, 1])])).toBeNull();
      // paying the old invoice lifts the block
      const inv = (await one<{ id: string }>(c, "select invoice_id id from invoice_status where customer_id = $1 and issued_on = current_date - 16", [limited])).id;
      await c.query("select record_payment($1, 2500, 'cash', $2)", [limited, inv]);
      expect(await errorOf(c, "select create_order($1, $2, 'whatsapp', $3::jsonb)", [w.mog, limited, lines([w.dairy, 1])])).toBeNull();
    }));

  it("confirm, order link and quote -> order are checked too", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 50 }]);
      const cust = await customer(c, w, 5000);
      await as(c, w.clerk.id);
      const o = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb) id", [w.mog, cust, lines([w.dairy, 2])])).id;
      await asAdmin(c);
      await c.query("update customers set credit_limit_minor = 4000 where id = $1", [cust]); // the limit went down
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select confirm_order($1)", [o])).toMatch(/credit limit/);
      // order link made for this customer
      const t = (await one<{ t: string }>(c, "select create_order_link($1, $2) t", [w.mog, cust])).t;
      await asService(c);
      expect(await errorOf(c, "select public_submit_order($1, 'Farm', '0611111111', $2::jsonb)", [t, lines([w.dairy, 1])])).toMatch(/credit limit/);
      // quote -> order
      await as(c, w.clerk.id);
      const q = (await one<{ id: string }>(c, "select create_quote($1, $2, $3::jsonb, current_date + 7, null) id", [w.mog, cust, lines([w.dairy, 1])])).id;
      expect(await errorOf(c, "select convert_quote($1)", [q])).toMatch(/credit limit/);
    }));

  it("the owner lets one order through: recorded on the order, audited, used once; a clerk cannot", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 50 }]);
      const cust = await customer(c, w, 2500);
      await creditInvoice(c, w, cust, 1);
      expect(await errorOf(c, "select allow_credit_once($1, 'x')", [cust])).toMatch(/not allowed/);
      await as(c, w.owner.id);
      const pass = (await one<{ id: string }>(c, "select allow_credit_once($1, 'Pays Friday') id", [cust])).id;
      await as(c, w.clerk.id);
      const r = (await one<{ r: { order_id: string } }>(c, "select post_counter_sale($1, $2::jsonb, $3, null) r", [w.mog, lines([w.dairy, 1]), cust])).r;
      const o = await one<{ credit_override_reason: string; credit_override_by: string; credit_override_at: string | null; credit_override_by_name: string }>(c,
        "select * from orders where id = $1", [r.order_id]);
      expect([o.credit_override_reason, o.credit_override_by, o.credit_override_by_name]).toEqual(["Pays Friday", w.owner.id, "Owner"]);
      expect(o.credit_override_at).not.toBeNull();
      // used: the next one is blocked again
      expect(await errorOf(c, "select post_counter_sale($1, $2::jsonb, $3, null)", [w.mog, lines([w.dairy, 1]), cust])).toMatch(/credit limit/);
      await asAdmin(c);
      expect((await all(c, "select 1 from audit_log where table_name = 'credit_passes' and row_id = $1", [pass])).length).toBeGreaterThanOrEqual(2);
      // a withdrawn pass is not used
      await as(c, w.owner.id);
      const p2 = (await one<{ id: string }>(c, "select allow_credit_once($1, null) id", [cust])).id;
      await c.query("select withdraw_credit_pass($1)", [p2]);
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select post_counter_sale($1, $2::jsonb, $3, null)", [w.mog, lines([w.dairy, 1]), cust])).toMatch(/credit limit/);
      // clerks cannot write passes or overrides directly
      expect(await errorOf(c, "insert into credit_passes (branch_id, customer_id, reason) values ($1, $2, 'x')", [w.mog, cust])).toMatch(/permission denied|row-level/);
      expect(await errorOf(c, "update orders set credit_override_at = now() where id = $1", [r.order_id])).toMatch(/./);
    }));
});

describe("price lists", () => {
  async function wholesale(c: pg.PoolClient, w: World) {
    await as(c, w.owner.id);
    const list = (await one<{ id: string }>(c, "select save_price_list($1, null, 'Wholesale', true, null) id", [w.mog])).id;
    await c.query("select set_price_list_item($1, $2, 2300)", [list, w.dairy]); // 23.00 instead of 25.00
    await c.query("select add_price_list_tier($1, $2, 100, 2100, null)", [list, w.dairy]); // 100+ bags: 21.00
    await c.query("select add_price_list_tier($1, null, 50, null, 5)", [list]); // 50+ bags of anything: 5% off
    return list;
  }

  it("an order line takes the customer's list price and the volume tier, else the normal price", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 300 }, { product: w.layers, bags: 300 }]);
      const list = await wholesale(c, w);
      const cust = await customer(c, w, null, "Big buyer");
      const other = await customer(c, w, null, "Normal buyer");
      await as(c, w.owner.id);
      await c.query("select set_customer_price_list($1, $2)", [cust, list]);
      await as(c, w.clerk.id);
      const price = async (customerId: string, product: string, bags: number) => {
        const o = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb) id", [w.mog, customerId, lines([product, bags])])).id;
        const l = await one<{ unit_price_minor: string; list_price_minor: string }>(c, "select * from order_lines where order_id = $1", [o]);
        return [Number(l.unit_price_minor), Number(l.list_price_minor)];
      };
      expect(await price(cust, w.dairy, 10)).toEqual([2300, 2300]);
      expect(await price(cust, w.dairy, 60)).toEqual([2185, 2185]); // 5% off 23.00
      expect(await price(cust, w.dairy, 100)).toEqual([2100, 2100]);
      expect(await price(cust, w.layers, 10)).toEqual([2000, 2000]); // not on the list: normal price
      expect(await price(cust, w.layers, 50)).toEqual([1900, 1900]); // but the all-products tier applies
      expect(await price(other, w.dairy, 100)).toEqual([2500, 2500]);
      // discounts stay as today: staff may go lower than the customer's price, never above
      expect(await errorOf(c, "select create_order($1, $2, 'whatsapp', $3::jsonb)", [w.mog, cust, lines([w.dairy, 1, 2400])])).toMatch(/above the list price/);
      const r = (await one<{ r: { order_id: string } }>(c, "select post_counter_sale($1, $2::jsonb, $3, 'cash') r", [w.mog, lines([w.dairy, 2, 2200]), cust])).r;
      expect(Number((await one<{ p: string }>(c, "select unit_price_minor p from order_lines where order_id = $1", [r.order_id])).p)).toBe(2200);
      // quote and quote -> order use the customer's price
      const q = (await one<{ id: string }>(c, "select create_quote($1, $2, $3::jsonb, current_date + 7, null) id", [w.mog, cust, lines([w.dairy, 5])])).id;
      expect(Number((await one<{ p: string }>(c, "select unit_price_minor p from quote_lines where quote_id = $1", [q])).p)).toBe(2300);
      const o = (await one<{ id: string }>(c, "select convert_quote($1) id", [q])).id;
      expect(Number((await one<{ p: string }>(c, "select unit_price_minor p from order_lines where order_id = $1", [o])).p)).toBe(2300);
      // an inactive list is ignored
      await as(c, w.owner.id);
      await c.query("select save_price_list($1, $2, 'Wholesale', false, null)", [w.mog, list]);
      await as(c, w.clerk.id);
      expect(await price(cust, w.dairy, 10)).toEqual([2500, 2500]);
    }));

  it("only the owner manages lists and assigns them; another branch cannot read them", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      const list = await wholesale(c, w);
      const cust = await customer(c, w, null);
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select save_price_list($1, null, 'Mine', true, null)", [w.mog])).toMatch(/not allowed/);
      expect(await errorOf(c, "select set_price_list_item($1, $2, 1)", [list, w.dairy])).toMatch(/not allowed/);
      expect(await errorOf(c, "select set_customer_price_list($1, $2)", [cust, list])).toMatch(/not allowed/);
      expect(await errorOf(c, "update customers set price_list_id = $2 where id = $1", [cust, list])).toMatch(/only the owner/);
      expect(await errorOf(c, "insert into price_list_items (branch_id, price_list_id, product_id, price_minor, currency) values ($1, $2, $3, 1, 'USD')", [w.mog, list, w.layers])).toMatch(/permission denied|row-level/);
      expect((await all(c, "select 1 from price_lists")).length).toBe(1); // own branch: readable
      for (const u of [w.thrClerk.id, w.store.id, w.acctAll.id]) {
        await as(c, u);
        expect((await all(c, "select 1 from price_lists")).length).toBe(0);
        expect((await all(c, "select 1 from price_list_items")).length).toBe(0);
        expect((await all(c, "select 1 from price_list_tiers")).length).toBe(0);
      }
      await as(c, w.thrClerk.id);
      expect((await all(c, "select 1 from customer_credit where branch_id = $1", [w.mog])).length).toBe(0);
      // a list of another branch cannot be given to a customer
      await as(c, w.owner.id);
      const thrList = (await one<{ id: string }>(c, "select save_price_list($1, null, 'Zone Hiiraan', true, null) id", [w.thr])).id;
      expect(await errorOf(c, "select set_customer_price_list($1, $2)", [cust, thrList])).toMatch(/not found in this branch/);
      // price changes are audited
      await asAdmin(c);
      expect((await all(c, "select 1 from audit_log where table_name = 'price_list_items'")).length).toBeGreaterThan(0);
    }));

  it("public pages show only the visiting customer's prices; a phone match gets the normal price", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 300 }]);
      const list = await wholesale(c, w);
      const cust = await customer(c, w, null, "Big buyer");
      await as(c, w.owner.id);
      await c.query("select set_customer_price_list($1, $2)", [cust, list]);
      await as(c, w.clerk.id);
      const own = (await one<{ t: string }>(c, "select create_order_link($1, $2) t", [w.mog, cust])).t;
      const anon = (await one<{ t: string }>(c, "select create_order_link($1) t", [w.mog])).t;
      await asService(c);
      type Prod = { id: string; price_minor: number; tiers: { min_bags: number; price_minor: number }[] };
      const prods = async (t: string) => (await one<{ r: { products: Prod[] } }>(c, "select public_order_link($1) r", [t])).r.products;
      const d = (await prods(own)).find((p) => p.id === w.dairy)!;
      expect(d.price_minor).toBe(2300);
      expect(d.tiers).toEqual([{ min_bags: 50, price_minor: 2185 }, { min_bags: 100, price_minor: 2100 }]);
      const n = (await prods(anon)).find((p) => p.id === w.dairy)!;
      expect([n.price_minor, n.tiers]).toEqual([2500, []]);
      expect(JSON.stringify(await prods(own))).not.toMatch(/cost|Wholesale/);
      // the anonymous link, typed with the customer's phone: the order is matched but keeps normal prices
      const r = (await one<{ r: { lines: { unit_price_minor: number }[] } }>(c,
        "select public_submit_order($1, 'Someone', '0611111111', $2::jsonb) r", [anon, lines([w.dairy, 100])])).r;
      expect(r.lines[0].unit_price_minor).toBe(2500);
      // the customer's own link: list price with the tier
      const r2 = (await one<{ r: { lines: { unit_price_minor: number }[] } }>(c,
        "select public_submit_order($1, 'Big buyer', '0611111111', $2::jsonb) r", [own, lines([w.dairy, 100])])).r;
      expect(r2.lines[0].unit_price_minor).toBe(2100);
      // the customer page shows the same own prices
      await as(c, w.clerk.id);
      const page = (await one<{ t: string }>(c, "select make_customer_page($1) t", [cust])).t;
      await asService(c);
      const cp = (await one<{ r: { products: Prod[] } }>(c, "select public_customer_page($1) r", [page])).r.products;
      expect(cp.find((p) => p.id === w.dairy)!.price_minor).toBe(2300);
    }));
});
