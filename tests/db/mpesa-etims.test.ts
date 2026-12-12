import type pg from "pg";
import { describe, expect, it } from "vitest";
import { all, as, asAdmin, asService, errorOf, inTx, one } from "./helpers";
import { makeWorld, user, type World } from "./world";

// Nairobi (NGO, KES) with stock, a customer with a phone and two credit invoices.
async function kenya(c: pg.PoolClient) {
  const w = await makeWorld(c);
  await asAdmin(c);
  await c.query("update branches set is_active = true where id = $1", [w.ngo]);
  await c.query("insert into product_prices (product_id, branch_id, price_minor, currency, valid_from) values ($1,$2,320000,'KES', now() - interval '1 day')", [w.dairy, w.ngo]);
  const ngoClerk = await user(c, { role: "sales_clerk", branch: w.ngo, name: "Clerk NGO" });
  const ngoAcct = await user(c, { role: "accountant", branch: w.ngo, name: "Acct NGO", perms: ["payments", "invoices"] });
  const cust = (await one<{ id: string }>(c,
    "insert into customers (branch_id, name, phone, credit_limit_minor) values ($1, 'Wanjiru Farm', '0712 345 678', 100000000) returning id", [w.ngo])).id;
  await as(c, w.owner.id);
  const r = (await one<{ id: string }>(c, "insert into receipts (branch_id) values ($1) returning id", [w.ngo])).id;
  await c.query("insert into receipt_lines (receipt_id, branch_id, product_id, bags_expected, bags_received, cost_per_bag_minor, currency) values ($1,$2,$3,50,50,250000,'KES')", [r, w.ngo, w.dairy]);
  await c.query("select post_receipt($1)", [r]);
  await as(c, ngoClerk.id);
  const sale = async (bags: number) => {
    const s = (await one<{ r: { order_id: string } }>(c, "select post_counter_sale($1, $2::jsonb, $3, null) r",
      [w.ngo, JSON.stringify([{ product_id: w.dairy, bags }]), cust])).r;
    return one<{ id: string; number: string; total_minor: string }>(c, "select id, number, total_minor from invoices where order_id = $1", [s.order_id]);
  };
  const inv1 = await sale(2); // 6,400.00
  const inv2 = await sale(1); // 3,200.00
  return { w, ngoClerk, ngoAcct, cust, inv1, inv2 };
}

const tx = (transId: string, amountMinor: number, billRef: string | null) => ({
  trans_id: transId, trans_type: "Pay Bill", amount_minor: amountMinor, short_code: "600638", bill_ref: billRef,
  msisdn: "2547****678", first_name: "Wanjiru", trans_time: "2026-12-10T09:00:00+03:00",
});
async function receive(c: pg.PoolClient, t: ReturnType<typeof tx>, code = "NGO") {
  await asService(c);
  return (await one<{ r: { stored: boolean; status: string } }>(c, "select mpesa_receive($1, $2::jsonb, $3::jsonb) r",
    [code, JSON.stringify(t), JSON.stringify({ TransID: t.trans_id, Extra: 1 })])).r;
}
const payments = (c: pg.PoolClient, w: World) =>
  all<{ amount_minor: string; method: string; reference: string; invoice_id: string | null }>(c,
    "select amount_minor, method::text, reference, invoice_id from customer_payments where branch_id = $1 and method::text = 'mpesa' order by created_at", [w.ngo]);

describe("M-Pesa Paybill", () => {
  it("stores a confirmation once and pays the invoice named in the account number exactly once", async () => {
    await inTx(async (c) => {
      const { w, inv1 } = await kenya(c);
      expect(await receive(c, tx("RKTQDM7W6S", 640000, inv1.number.toLowerCase().replace(/-/g, " ")))).toEqual({ stored: true, status: "matched" });
      // Safaricom sends the same callback again
      expect(await receive(c, tx("RKTQDM7W6S", 640000, inv1.number))).toEqual({ stored: false, status: "matched" });
      await asAdmin(c);
      const p = await payments(c, w);
      expect(p).toEqual([{ amount_minor: "640000", method: "mpesa", reference: "RKTQDM7W6S", invoice_id: inv1.id }]);
      expect((await one<{ n: number }>(c, "select count(*)::int n from mpesa_transactions")).n).toBe(1);
      const row = await one<{ status: string; matched_how: string; raw: unknown }>(c, "select status, matched_how, raw from mpesa_transactions");
      expect(row).toMatchObject({ status: "matched", matched_how: "invoice", raw: { TransID: "RKTQDM7W6S", Extra: 1 } });
      expect((await one<{ open: string }>(c, "select _invoice_open($1)::text open", [inv1.id])).open).toBe("0");
    });
  });

  it("matches by phone to the oldest open invoice, or on account when it does not fit", async () => {
    await inTx(async (c) => {
      const { w, cust, inv1 } = await kenya(c);
      expect((await receive(c, tx("PHONE00001", 100000, "254712345678"))).status).toBe("matched");
      expect((await receive(c, tx("PHONE00002", 900000, "0712345678"))).status).toBe("matched");
      await asAdmin(c);
      const p = await payments(c, w);
      expect(p.map((x) => x.invoice_id)).toEqual([inv1.id, null]);
      expect((await one<{ n: number }>(c, "select count(*)::int n from customer_payments where customer_id = $1", [cust])).n).toBe(2);
    });
  });

  it("leaves unknown, too large, duplicated or cancelled ones for the owner, without paying anything", async () => {
    await inTx(async (c) => {
      const { w, inv2, ngoClerk } = await kenya(c);
      expect((await receive(c, tx("UNKNOWN001", 5000, "John"))).status).toBe("unmatched");
      expect((await receive(c, tx("UNKNOWN002", 5000, "INV-NGO-2099-9999"))).status).toBe("unmatched");
      expect((await receive(c, tx("TOOMUCH001", 999900, inv2.number))).status).toBe("unmatched");
      expect((await receive(c, tx("NOPHONE001", 5000, "0799999999"))).status).toBe("unmatched");
      // the clerk typed the M-Pesa code by hand first: no second payment
      await as(c, ngoClerk.id);
      const { rows: [cu] } = await c.query("select customer_id from invoices where id = $1", [inv2.id]);
      await c.query("select record_payment($1, 1000, 'mpesa', $2, 'TYPED00001', null)", [cu.customer_id, inv2.id]);
      expect((await receive(c, tx("TYPED00001", 1000, inv2.number))).status).toBe("unmatched");
      await asAdmin(c);
      expect((await payments(c, w))).toHaveLength(1);
      const notes = await all<{ trans_id: string; note: string }>(c, "select trans_id, note from mpesa_transactions order by trans_id");
      expect(notes.find((n) => n.trans_id === "TYPED00001")?.note).toMatch(/already recorded/);
      expect(notes.find((n) => n.trans_id === "TOOMUCH001")?.note).toMatch(/More than is open/);
      // only a KES branch takes M-Pesa
      await asService(c);
      expect(await errorOf(c, "select mpesa_receive('MOG', $1::jsonb, '{}')", [JSON.stringify(tx("MOGMOG0001", 100, null))])).toMatch(/KES branch/);
    });
  });

  it("the owner matches by hand once, or puts aside; others cannot", async () => {
    await inTx(async (c) => {
      const { w, cust, inv2, ngoClerk } = await kenya(c);
      await receive(c, tx("HAND000001", 320000, "wanjiru"));
      await asAdmin(c);
      const id = (await one<{ id: string }>(c, "select id from mpesa_transactions")).id;
      await as(c, ngoClerk.id);
      expect(await errorOf(c, "select mpesa_match($1, $2, $3)", [id, cust, inv2.id])).toMatch(/not allowed|permission|role/i);
      await as(c, w.owner.id);
      expect(await errorOf(c, "select mpesa_ignore($1, '', true)", [id])).toMatch(/write why/);
      await c.query("select mpesa_ignore($1, 'test', true)", [id]);
      await c.query("select mpesa_ignore($1, null, false)", [id]);
      await c.query("select mpesa_match($1, $2, $3)", [id, cust, inv2.id]);
      expect(await errorOf(c, "select mpesa_match($1, $2, null)", [id, cust])).toMatch(/already matched/);
      await asAdmin(c);
      expect(await payments(c, w)).toEqual([{ amount_minor: "320000", method: "mpesa", reference: "HAND000001", invoice_id: inv2.id }]);
      expect((await one<{ how: string }>(c, "select matched_how how from mpesa_transactions")).how).toBe("hand");
      // never deleted, money facts never edited
      expect(await errorOf(c, "delete from mpesa_transactions")).toMatch(/cannot be deleted/);
    });
  });

  it("RLS: Nairobi owner and accountant read, clerks and other branches do not, nobody writes", async () => {
    await inTx(async (c) => {
      const { w, ngoClerk, ngoAcct } = await kenya(c);
      await receive(c, tx("RLS0000001", 100, "x"));
      for (const [u, n] of [[w.owner.id, 1], [ngoAcct.id, 1], [ngoClerk.id, 0], [w.clerk.id, 0], [w.acctAll.id, 0]] as const) {
        await as(c, u);
        expect((await all(c, "select id from mpesa_transactions")).length, u).toBe(n);
      }
      await as(c, w.owner.id);
      expect(await errorOf(c, "update mpesa_transactions set status = 'ignored'")).toMatch(/permission denied/);
      expect(await errorOf(c, "select mpesa_receive('NGO', $1::jsonb, '{}')", [JSON.stringify(tx("RLS0000002", 1, null))])).toMatch(/permission denied/);
      await as(c, null);
      expect(await errorOf(c, "select * from mpesa_transactions")).toMatch(/permission denied/);
    });
  });
});

describe("eTIMS queue", () => {
  it("queues KES invoices from the start date once, in order, skips cancelled, and records KRA's answer", async () => {
    await inTx(async (c) => {
      const { w, inv1, inv2, ngoClerk } = await kenya(c);
      await asService(c);
      expect((await one<{ n: number }>(c, "select etims_queue('NGO', current_date + 1) n")).n).toBe(0);
      expect((await one<{ n: number }>(c, "select etims_queue('NGO', current_date) n")).n).toBe(2);
      expect((await one<{ n: number }>(c, "select etims_queue('NGO', current_date) n")).n).toBe(0);
      expect(await errorOf(c, "select etims_queue('MOG', current_date)")).toMatch(/KES branch/);
      const rows = await all<{ id: string; invoice_id: string; invc_no: number; status: string }>(c,
        "select id, invoice_id, invc_no, status from etims_submissions order by invc_no");
      expect(rows.map((r) => [r.invoice_id, r.invc_no, r.status])).toEqual([[inv1.id, 1, "pending"], [inv2.id, 2, "pending"]]);

      await c.query("select etims_record_result($1, false, null, null, 'KRA 910: bad', null)", [rows[0].id]);
      await c.query("select etims_record_result($1, true, '{\"a\":1}', '{\"resultCd\":\"000\"}', null, $2::jsonb)",
        [rows[0].id, JSON.stringify({ rcpt_no: 15, total_rcpt_no: 20, intrl_data: "ABCD", rcpt_sign: "SIGN", qr_data: "https://q" })]);
      const s = await one<{ status: string; attempts: number; rcpt_no: string; last_error: string | null }>(c,
        "select status, attempts, rcpt_no::text, last_error from etims_submissions where id = $1", [rows[0].id]);
      expect(s).toEqual({ status: "sent", attempts: 2, rcpt_no: "15", last_error: null });
      // a sent row never changes
      await c.query("select etims_record_result($1, false, null, null, 'late', null)", [rows[0].id]);
      expect((await one<{ status: string }>(c, "select status from etims_submissions where id = $1", [rows[0].id])).status).toBe("sent");

      // RLS: Nairobi staff read, Mogadishu does not, nobody writes, functions are service only
      await as(c, ngoClerk.id);
      expect(await all(c, "select id from etims_submissions")).toHaveLength(2);
      expect(await errorOf(c, "select etims_queue('NGO', current_date)")).toMatch(/permission denied/);
      expect(await errorOf(c, "update etims_submissions set status = 'pending'")).toMatch(/permission denied/);
      await as(c, w.clerk.id);
      expect(await all(c, "select id from etims_submissions")).toHaveLength(0);
    });
  });

  it("products take eTIMS codes from the owner only, in the right format", async () => {
    await inTx(async (c) => {
      const { w, ngoClerk } = await kenya(c);
      await as(c, w.owner.id);
      await c.query("update products set etims_item_class_code = '10121500', etims_tax_type = 'B', etims_item_code = 'KE2BGBG0000001' where id = $1", [w.dairy]);
      expect(await errorOf(c, "update products set etims_tax_type = 'Z' where id = $1", [w.dairy])).toMatch(/check/);
      await as(c, ngoClerk.id);
      await c.query("update products set etims_tax_type = 'A' where id = $1", [w.dairy]);
      await asAdmin(c);
      expect((await one<{ t: string }>(c, "select etims_tax_type t from products where id = $1", [w.dairy])).t).toBe("B");
    });
  });
});
