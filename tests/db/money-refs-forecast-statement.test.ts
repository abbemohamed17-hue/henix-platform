import { describe, expect, it } from "vitest";
import type pg from "pg";
import { all, as, asService, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive, type World } from "./world";

const lines = (product_id: string, bags: number) => JSON.stringify([{ product_id, bags }]);

/** A credit sale to a named customer; returns the invoice id. 25.00 per dairy bag. */
async function creditSale(c: pg.PoolClient, w: World, cust: string, bags: number, terms = 0) {
  const r = (await one<{ r: { order_id: string } }>(c, "select post_counter_sale($1, $2::jsonb, $3, null) r", [w.mog, lines(w.dairy, bags), cust])).r;
  const inv = (await one<{ id: string }>(c, "select id from invoices where order_id = $1", [r.order_id])).id;
  if (terms) await c.query("select set_invoice_terms($1, $2)", [inv, terms]);
  return inv;
}

/** Move an invoice back in time (database owner, triggers off for this one update). */
async function backdateInvoice(c: pg.PoolClient, inv: string, days: number, me: string) {
  await c.query("reset role");
  await c.query("set local session_replication_role = replica");
  await c.query("update invoices set issued_on = current_date - $2::int where id = $1", [inv, days]);
  await c.query("set local session_replication_role = origin");
  await as(c, me);
}

describe("B2 payment transaction references", () => {
  it("mobile money needs a reference; a reference is used once per branch and method", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.clerk.id);
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm R', null, null, null) as id", [w.mog])).id;
      for (const m of ["evc_plus", "zaad", "edahab", "mpesa"]) {
        expect(await errorOf(c, "select record_payment($1, 1000, $2::payment_method, null, null, null)", [cust, m])).toMatch(/transaction reference/);
        expect(await errorOf(c, "select record_payment($1, 1000, $2::payment_method, null, '  ', null)", [cust, m])).toMatch(/transaction reference/);
      }
      // cash and the old generic mobile money need none
      expect(await errorOf(c, "select record_payment($1, 1000, 'cash', null, null, null)", [cust])).toBeNull();
      expect(await errorOf(c, "select record_payment($1, 1000, 'mobile_money', null, null, null)", [cust])).toBeNull();

      const first = (await one<{ id: string }>(c, "select record_payment($1, 1000, 'evc_plus', null, 'AB 123', null) id", [cust])).id;
      // same code typed again (other spacing / case) is refused and names the first payment
      const dup = await errorOf(c, "select record_payment($1, 1000, 'evc_plus', null, 'ab123', null)", [cust]);
      expect(dup).toMatch(/already recorded on payment PAY-MOG-/);
      // the same code on another method is a different transaction
      expect(await errorOf(c, "select record_payment($1, 1000, 'zaad', null, 'AB123', null)", [cust])).toBeNull();
      // cash references are free notes and may repeat
      await c.query("select record_payment($1, 500, 'cash', null, 'receipt book', null)", [cust]);
      expect(await errorOf(c, "select record_payment($1, 500, 'cash', null, 'receipt book', null)", [cust])).toBeNull();
      // bank references are checked too
      await c.query("select record_payment($1, 500, 'bank', null, 'TT-9', null)", [cust]);
      expect(await errorOf(c, "select record_payment($1, 500, 'bank', null, 'tt-9', null)", [cust])).toMatch(/already recorded/);

      // undoing the payment frees the reference, so it can be typed again correctly
      await c.query("select undo_payment($1, 'wrong customer')", [first]);
      expect(await errorOf(c, "select record_payment($1, 1000, 'evc_plus', null, 'AB123', null)", [cust])).toBeNull();
    }));

  it("the counter sale also needs the reference for EVC Plus; other branches keep their own references", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select post_counter_sale($1, $2::jsonb, null, 'evc_plus')", [w.mog, lines(w.dairy, 1)])).toMatch(/transaction reference/);
      await c.query("select post_counter_sale($1, $2::jsonb, null, 'evc_plus', 'X77')", [w.mog, lines(w.dairy, 1)]);
      expect(await errorOf(c, "select post_counter_sale($1, $2::jsonb, null, 'evc_plus', 'x77')", [w.mog, lines(w.dairy, 1)])).toMatch(/already recorded/);

      // the third branch may hold the same code: uniqueness is per branch
      await as(c, w.thrClerk.id);
      const t = (await one<{ id: string }>(c, "select create_customer($1, 'THR farm', null, null, null) as id", [w.thr])).id;
      expect(await errorOf(c, "select record_payment($1, 1000, 'evc_plus', null, 'X77', null)", [t])).toBeNull();
      // and cannot see the Mogadishu payment
      expect((await all(c, "select 1 from customer_payments where branch_id = $1", [w.mog])).length).toBe(0);
    }));
});

describe("B4 cash forecast", () => {
  it("puts open invoice money in the late bucket or the week it is due, and planned expenses as money out", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 50 }]);
      await as(c, w.clerk.id);
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm F', null, null, 100000000) as id", [w.mog])).id;
      const late = await creditSale(c, w, cust, 2);            // 50.00, due 10 days ago
      await backdateInvoice(c, late, 10, w.clerk.id);
      await creditSale(c, w, cust, 4);                           // 100.00 due today -> week 1
      const part = await creditSale(c, w, cust, 4, 14);          // 100.00 due in 14 days -> week 3
      await c.query("select record_payment($1, 3000, 'cash', $2)", [cust, part]); // 70.00 left
      const voided = await creditSale(c, w, cust, 1, 7);         // cancelled: never expected
      await c.query("select void_invoice($1, 'wrong', true)", [voided]);
      await creditSale(c, w, cust, 1, 30);                       // 25.00 due in 30 days -> week 5

      // only the owner plans expenses
      expect(await errorOf(c, "select add_planned_expense($1, current_date + 8, 4000, 'Rent')", [w.mog])).toMatch(/not allowed/);
      await as(c, w.owner.id);
      await c.query("select add_planned_expense($1, current_date + 8, 4000, 'Rent')", [w.mog]);
      await c.query("select add_planned_expense($1, current_date - 2, 1000, 'Fuel not yet paid')", [w.mog]);
      const gone = (await one<{ id: string }>(c, "select add_planned_expense($1, current_date + 1, 99999, 'Typed wrong') id", [w.mog])).id;
      await c.query("select cancel_planned_expense($1)", [gone]);
      expect(await errorOf(c, "select add_planned_expense($1, current_date + 400, 100, 'x')", [w.mog])).toMatch(/one year/);
      expect(await errorOf(c, "select add_planned_expense($1, current_date, 100, ' ')", [w.mog])).toMatch(/what the money is for/);
      expect(await errorOf(c, "update planned_expenses set amount_minor = 1 where id = $1", [gone])).toBeTruthy();

      type Row = { bucket: number; money_in_minor: string; money_out_minor: string; invoices: number; currency: string };
      const rows = await all<Row>(c, "select * from cash_forecast($1)", [w.mog]);
      expect(rows.map((r) => r.bucket)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
      const by = (b: number) => rows.find((r) => r.bucket === b)!;
      expect([Number(by(0).money_in_minor), Number(by(0).money_out_minor)]).toEqual([5000, 1000]);
      expect(Number(by(1).money_in_minor)).toBe(10000);
      expect(Number(by(2).money_out_minor)).toBe(4000);
      expect(Number(by(3).money_in_minor)).toBe(7000);
      expect(Number(by(5).money_in_minor)).toBe(2500);
      expect(rows.reduce((a, r) => a + Number(r.money_in_minor), 0)).toBe(24500);
      expect(by(1).currency).toBe("USD");

      // accountant with the reports tick reads; clerk, storekeeper and the other branch do not
      await as(c, w.acct.id);
      expect((await all(c, "select * from cash_forecast($1)", [w.mog])).length).toBe(9);
      expect((await all(c, "select * from planned_expenses")).length).toBe(3);
      expect(await errorOf(c, "select add_planned_expense($1, current_date, 100, 'x')", [w.mog])).toMatch(/not allowed/);
      for (const u of [w.clerk.id, w.store.id, w.thrClerk.id]) {
        await as(c, u);
        expect(await errorOf(c, "select * from cash_forecast($1)", [w.mog])).toMatch(/not allowed/);
        expect((await all(c, "select * from planned_expenses")).length).toBe(0);
      }
      await as(c, w.thrClerk.id);
      expect(await errorOf(c, "select add_planned_expense($1, current_date, 100, 'x')", [w.mog])).toMatch(/not allowed/);
    }));
});

describe("B5 customer statement", () => {
  it("running balance ends at the customer balance; opening covers everything before the period", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 50 }]);
      await as(c, w.clerk.id);
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm S', null, null, 100000000) as id", [w.mog])).id;
      const old = await creditSale(c, w, cust, 2);                  // 50.00, 40 days ago
      const a = await creditSale(c, w, cust, 4, 14);                // 100.00 today
      await c.query("select record_payment($1, 3000, 'evc_plus', $2, 'EVC-1', current_date)", [cust, a]);
      await c.query("select correct_invoice($1, 9000, 'discount agreed')", [a]); // -10.00
      const b = await creditSale(c, w, cust, 1, 7);                 // 25.00
      await c.query("select void_invoice($1, 'customer changed mind', true)", [b]);
      const p = (await one<{ id: string }>(c, "select record_payment($1, 1000, 'cash', null, null, current_date) id", [cust])).id;
      await c.query("select undo_payment($1, 'typed twice')", [p]);
      // backdated last: an invoice 40 days old would (rightly) block more credit sales
      await backdateInvoice(c, old, 40, w.clerk.id);

      type L = { line: number; kind: string; amount_minor: string; balance_minor: string; reference: string | null; detail: string | null };
      const st = await all<L>(c, "select * from customer_statement($1, current_date - 30, current_date)", [cust]);
      const bal = Number((await one<{ b: string }>(c, "select balance_minor b from customer_balances where customer_id = $1", [cust])).b);
      expect(st[0].kind).toBe("opening");
      expect(Number(st[0].balance_minor)).toBe(5000);
      const closing = st[st.length - 1];
      expect(closing.kind).toBe("closing");
      expect(Number(closing.balance_minor)).toBe(bal);
      expect(bal).toBe(5000 + 10000 - 3000 - 1000 + 2500 - 2500 - 1000 + 1000);
      // every running balance is the previous one plus the line
      const mid = st.slice(1, -1);
      expect(mid.map((x) => x.kind).sort()).toEqual(["correction", "invoice", "invoice", "payment", "payment", "undo", "void"].sort());
      let run = Number(st[0].balance_minor);
      for (const x of mid) { run += Number(x.amount_minor); expect(Number(x.balance_minor)).toBe(run); }
      expect(mid.find((x) => x.kind === "payment" && x.reference === "EVC-1")).toBeTruthy();

      // whole history: opening 0, same closing
      const allTime = await all<L>(c, "select * from customer_statement($1, null, null)", [cust]);
      expect(Number(allTime[0].balance_minor)).toBe(0);
      expect(Number(allTime[allTime.length - 1].balance_minor)).toBe(bal);
      expect(await errorOf(c, "select * from customer_statement($1, current_date, current_date - 1)", [cust])).toMatch(/start date is after/);

      // access: accountant with customer balances yes; storekeeper and the other branch no
      await as(c, w.acct.id);
      expect((await all(c, "select * from customer_statement($1, null, null)", [cust])).length).toBe(allTime.length);
      for (const u of [w.store.id, w.thrClerk.id]) {
        await as(c, u);
        expect(await errorOf(c, "select * from customer_statement($1, null, null)", [cust])).toMatch(/not allowed/);
      }
      await as(c, null);
      expect(await errorOf(c, "select * from customer_statement($1, null, null)", [cust])).toBeTruthy();
      expect(await errorOf(c, "select * from public_customer_statement('x', null, null)")).toBeTruthy();

      // the customer's own page: same numbers, no staff reasons
      await as(c, w.clerk.id);
      const token = (await one<{ t: string }>(c, "select make_customer_page($1) t", [cust])).t;
      await asService(c);
      const pub = await all<L>(c, "select * from public_customer_statement($1, current_date - 30, null)", [token]);
      expect(Number(pub[pub.length - 1].balance_minor)).toBe(bal);
      const text = JSON.stringify(pub);
      for (const secret of ["discount agreed", "changed mind", "typed twice"]) expect(text).not.toContain(secret);
      expect((await all(c, "select * from public_customer_statement($1, null, null)", ["z".repeat(48)])).length).toBe(0);
    }));

  it("an untrusted (self sign-up) page shows no statement", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await asService(c);
      const r = await one<{ r: { token: string } }>(c, "select public_register_customer('MOG', 'Web farm', '+252612345678', null) r");
      expect((await all(c, "select * from public_customer_statement($1, null, null)", [r.r.token])).length).toBe(0);
      void w;
    }));
});
