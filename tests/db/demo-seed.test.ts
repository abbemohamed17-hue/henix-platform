import { describe, expect, it } from "vitest";
import type pg from "pg";
import { as, asAdmin, inTx, one } from "./helpers";
import { DEMO_USERS, assertNotProduction, inspectTarget, seedDemo, wipeDemo } from "../../scripts/demo/seed-lib.mjs";

async function demoUsers(c: pg.PoolClient) {
  const ids: Record<string, string> = {};
  for (const u of DEMO_USERS) {
    ids[u.key] = (await one<{ id: string }>(c, "insert into auth.users (email) values ($1) returning id", [u.email])).id;
  }
  return ids;
}
const n = async (c: pg.PoolClient, sql: string) => Number((await one<{ n: string }>(c, sql)).n);

describe("demo site seed", () => {
  it("a reduced seed (12 days) makes every kind of record, and stock equals the ledger sum", async () => {
    await inTx(async (c) => {
      await asAdmin(c);
      expect((await inspectTarget(c)).state).toBe("empty");
      const ids = await demoUsers(c);
      const res = await seedDemo(c, { userIds: ids, days: 12 });
      await asAdmin(c);
      // only refusals the real app also gives (too little stock for a quote that became an order)
      for (const k of Object.keys(res.failed)) expect(k).toMatch(/not enough stock/);
      expect(res.ok).toBeGreaterThan(150);

      for (const [t, min] of [["branches", 2], ["products", 6], ["materials", 9], ["suppliers", 5], ["recipes", 6], ["deliveries", 8],
        ["batches", 6], ["finished_lots", 10], ["lab_results", 5], ["shipments", 1], ["receipts", 2], ["customers", 18], ["orders", 25],
        ["invoices", 20], ["customer_payments", 15], ["quotes", 2], ["customer_contacts", 2], ["delivery_runs", 2], ["expenses", 8],
        ["supplier_payments", 1], ["planned_expenses", 2], ["sales_targets", 2]] as const) {
        expect(await n(c, `select count(*) n from public.${t}`), t).toBeGreaterThanOrEqual(min);
      }
      // history spreads over the days, nothing lies in the future
      expect(await n(c, "select count(distinct (created_at at time zone 'Africa/Nairobi')::date) n from orders")).toBeGreaterThanOrEqual(8);
      expect(await n(c, "select count(*) n from orders where created_at > now()")).toBe(0);
      expect(await n(c, "select count(*) n from stock_moves where at > now()")).toBe(0);
      expect(await n(c, "select count(*) n from customer_payments p join invoices i on i.id = p.invoice_id where p.paid_on < i.issued_on")).toBe(0);
      expect(await n(c, "select count(*) n from invoices i join orders o on o.id = i.order_id where i.created_at < o.created_at")).toBe(0);
      // every customer phone is in the fake 555 range
      expect(await n(c, "select count(*) n from customers where phone is not null and phone !~ '^\\+25(2615|47555)'")).toBe(0);

      // stock = sum of the ledger, per branch and product, and no lot below zero (read as the owner)
      await as(c, ids.owner);
      const rows = (await c.query(`select s.branch_id, s.product_id, s.bags,
          (select coalesce(sum(m.qty_bags), 0) from stock_moves m where m.branch_id = s.branch_id and m.product_id = s.product_id) ledger
          from stock_by_product s`)).rows;
      expect(rows.length).toBe(12);
      for (const r of rows) expect(Number(r.bags)).toBe(Number(r.ledger));
      expect(await n(c, "select count(*) n from stock_by_lot where bags < 0")).toBe(0);
      const total = await n(c, "select coalesce(sum(bags), 0) n from stock_by_product");
      expect(total).toBe(await n(c, "select coalesce(sum(qty_bags), 0) n from stock_moves where product_id is not null"));
      // the owner's reports have something to show
      const mog = await one<{ id: string }>(c, "select id from branches where code = 'CST'");
      const m = await one<{ r: { sales: { count: number }; owing: { total_minor: number } } }>(c, "select morning_report($1, local_today(), 15) r", [mog.id]);
      expect(m.r.sales.count).toBeGreaterThan(0);

      // a second seed and a foreign branch are refused; a wipe empties the demo again
      await asAdmin(c);
      expect((await inspectTarget(c)).state).toBe("demo");
      await expect(seedDemo(c, { userIds: ids, days: 1 })).rejects.toThrow(/refusing/);
      await c.query("savepoint real");
      await c.query("insert into branches (code, name, kind, currency) values ('MOG','Mogadishu','sales','USD')");
      expect((await inspectTarget(c)).state).toBe("real");
      await expect(wipeDemo(c)).rejects.toThrow(/refusing/);
      await c.query("rollback to savepoint real");
      await wipeDemo(c);
      expect((await inspectTarget(c)).state).toBe("empty");
      expect(await n(c, "select count(*) n from stock_moves")).toBe(0);
    });
  });

  it("a database with real logins is never seeded", async () => {
    await inTx(async (c) => {
      await asAdmin(c);
      await c.query("insert into auth.users (email) values ('p252610000001@phone.henix.app')");
      expect((await inspectTarget(c)).state).toBe("real");
      await expect(seedDemo(c, { userIds: { owner: "x", sales_clerk: "y", storekeeper: "z" } })).rejects.toThrow(/refusing/);
    });
  });

  it("the production project is refused by name, in any URL form", () => {
    expect(() => assertNotProduction("postgresql://postgres.iofurnozjcvrsemclidi:pw@aws-0-eu.pooler.supabase.com:5432/postgres")).toThrow(/PRODUCTION/);
    expect(() => assertNotProduction("https://IOFURNOZJCVRSEMCLIDI.supabase.co")).toThrow(/PRODUCTION/);
    expect(() => assertNotProduction("postgresql://postgres:pw@db.abcdefghijklmnopqrst.supabase.co:5432/postgres", undefined)).not.toThrow();
  });
});
