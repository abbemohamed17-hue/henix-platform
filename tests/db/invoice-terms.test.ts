import { describe, expect, it } from "vitest";
import { as, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive } from "./world";

const lines = (product_id: string, bags: number) => JSON.stringify([{ product_id, bags }]);

describe("payment terms and part payments on invoices", () => {
  it("terms set the due date; part payment leaves the rest open; only staff can change terms", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 20 }]);
      await as(c, w.clerk.id);
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm T', null, null, 1000000) as id", [w.mog])).id;
      const r = (await one<{ r: { order_id: string } }>(c, "select post_counter_sale($1, $2::jsonb, $3, null) r", [w.mog, lines(w.dairy, 4), cust])).r;
      const inv = await one<{ invoice_id: string; terms_days: number; due_on: string; issued_on: string; total_minor: string }>(
        c, "select invoice_id, terms_days, due_on::text, issued_on::text, total_minor from invoice_status where order_id = $1", [r.order_id]);
      // default: pay on the spot, due the day it is issued
      expect(inv.terms_days).toBe(0);
      expect(inv.due_on).toBe(inv.issued_on);

      const due = (await one<{ d: string }>(c, "select set_invoice_terms($1, 14)::text d", [inv.invoice_id])).d;
      const s = await one<{ terms_days: number; due_on: string; is_overdue: boolean }>(
        c, "select terms_days, due_on::text, is_overdue from invoice_status where invoice_id = $1", [inv.invoice_id]);
      expect(s.terms_days).toBe(14);
      expect(s.due_on).toBe(due);
      expect(s.is_overdue).toBe(false);
      expect(await errorOf(c, "select set_invoice_terms($1, 10)", [inv.invoice_id])).toMatch(/on the spot, 7, 14 or 30/);

      // a direct update is refused: the row stays locked
      expect(await errorOf(c, "update invoices set terms_days = 30 where id = $1", [inv.invoice_id])).toMatch(/cannot be edited|permission/);

      // part payment: 100.00 total, 79.00 paid, 21.00 open
      expect(Number(inv.total_minor)).toBe(10000);
      await c.query("select record_payment($1, 7900, 'cash', $2)", [cust, inv.invoice_id]);
      const p = await one<{ paid_minor: string; open_minor: string }>(c, "select paid_minor, open_minor from invoice_status where invoice_id = $1", [inv.invoice_id]);
      expect(Number(p.paid_minor)).toBe(7900);
      expect(Number(p.open_minor)).toBe(2100);

      // the storekeeper cannot change terms
      await as(c, w.store.id);
      expect(await errorOf(c, "select set_invoice_terms($1, 7)", [inv.invoice_id])).toBeTruthy();

      // a cancelled invoice keeps its terms
      await as(c, w.clerk.id);
      await c.query("select void_invoice($1, 'wrong', true)", [inv.invoice_id]);
      expect(await errorOf(c, "select set_invoice_terms($1, 7)", [inv.invoice_id])).toMatch(/cancelled/);
    }));
});
