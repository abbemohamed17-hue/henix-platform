import { describe, expect, it } from "vitest";
import { all, as, asAdmin, asService, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive, user, type World } from "./world";
import type pg from "pg";

type Report = {
  sales: { count: number; total_minor: number; bags: number; top: { name: string; bags: number; total_minor: number }[] };
  money_in_minor: number; expenses_minor: number;
  owing: { total_minor: number; overdue_minor: number; customers: { name: string; balance_minor: number; overdue_minor: number }[] } | null;
  low_stock: { name: string; bags: number; reorder_level_bags: number }[] | null;
  orders: { open: number; late_count: number; late: { number: string; days: number }[] } | null;
  inbox: { new_that_day: number; unread: number } | null;
};
const report = async (c: pg.PoolClient, branch: string, fn = "morning_report") =>
  (await one<{ r: Report }>(c, `select ${fn}($1, current_date, 2) r`, [branch])).r;

/** One day of trading in MOG: a cash sale, a credit sale, an expense, a late order and a website question. */
async function trade(c: pg.PoolClient, w: World) {
  await receive(c, w, [{ product: w.dairy, bags: 40 }, { product: w.layers, bags: 12 }]);
  await asAdmin(c);
  const cust = (await one<{ id: string }>(c,
    "insert into customers (branch_id, name, phone, credit_limit_minor) values ($1, 'Hodan Farm', '+252615550002', 1000000) returning id", [w.mog])).id;
  await as(c, w.clerk.id);
  const line = (p: string, bags: number) => ({ product_id: p, bags });
  await c.query("select post_counter_sale($1, $2::jsonb, null, 'cash', null, null, null)", [w.mog, JSON.stringify([line(w.dairy, 4), line(w.layers, 3)])]);
  await c.query("select post_counter_sale($1, $2::jsonb, $3, 'cash', null, null, 1000)", [w.mog, JSON.stringify([line(w.dairy, 2)]), cust]);
  await c.query("insert into expenses (branch_id, category, amount_minor, currency) values ($1, 'Fuel', 3000, 'USD')", [w.mog]);
  const order = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb, null, null) id",
    [w.mog, cust, JSON.stringify([line(w.dairy, 1)])])).id;
  await asAdmin(c);
  await c.query("update orders set ordered_at = now() - interval '3 days' where id = $1", [order]);
  await asService(c);
  await c.query("select public_inbox_message('MOG', 'price', 'Ali', '0615550011', null, 'Price for 100 bags?')");
  return { cust };
}

describe("morning report", () => {
  it("owner: yesterday's sales, money, who owes (overdue part), low stock, late orders and inbox of a branch", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await trade(c, w);
      await as(c, w.owner.id);
      const r = await report(c, w.mog);
      expect(r.sales).toMatchObject({ count: 2, total_minor: 4 * 2500 + 3 * 2000 + 2 * 2500, bags: 9 });
      expect(r.sales.top[0]).toEqual({ name: "Dairy Meal 70kg", bags: 6, total_minor: 15000 });
      expect(r.money_in_minor).toBe(4 * 2500 + 3 * 2000 + 1000);
      expect(r.expenses_minor).toBe(3000);
      expect(r.owing).toEqual({ total_minor: 4000, overdue_minor: 4000, customers: [{ name: "Hodan Farm", phone: "+252615550002", balance_minor: 4000, overdue_minor: 4000 }] });
      expect(r.low_stock).toEqual([{ name: "Layers Mash 50kg", bags: 9, reorder_level_bags: 10 }]);
      expect(r.orders).toMatchObject({ open: 1, late_count: 1 });
      expect(r.orders!.late[0].days).toBe(4); // ordered 3 days ago, counted on the morning after the report day
      expect(r.inbox).toEqual({ new_that_day: 1, unread: 1 });

      // the other branch had a quiet day
      const thr = await report(c, w.thr);
      expect(thr.sales.count).toBe(0);
      expect(thr.owing?.customers).toEqual([]);
    }));

  it("accountant with the reports tick: own branch only, and only the sections she is ticked for", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await trade(c, w);
      await as(c, w.acct.id); // reports, invoices, payments, customer_balances
      const r = await report(c, w.mog);
      expect(r.sales.count).toBe(2);
      expect(r.owing?.total_minor).toBe(4000);
      expect(r.low_stock).toBeNull();
      expect(r.orders).toBeNull();
      expect(r.inbox).toBeNull(); // the inbox can hold private email: never for an accountant
      await as(c, w.acctAll.id);
      const all2 = await report(c, w.mog);
      expect(all2.low_stock).not.toBeNull();
      expect(all2.orders).not.toBeNull();
      expect(all2.inbox).toBeNull();
      // another branch: refused
      expect(await errorOf(c, "select morning_report($1, current_date, 2)", [w.thr])).toMatch(/not allowed/);
    }));

  it("nobody else reads it: other roles, another branch, no reports tick, inactive, anon", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await trade(c, w);
      await asAdmin(c);
      const noTick = await user(c, { role: "accountant", branch: w.mog, name: "Invoices only", perms: ["invoices", "stock"] });
      const thrAcct = await user(c, { role: "accountant", branch: w.thr, name: "THR accountant", perms: ["reports", "customer_balances"] });
      for (const id of [w.clerk.id, w.store.id, w.thrClerk.id, w.inactive.id, noTick.id, thrAcct.id]) {
        await as(c, id);
        expect(await errorOf(c, "select morning_report($1, current_date, 2)", [w.mog])).toMatch(/not allowed/);
        expect(await errorOf(c, "select mark_morning_read($1, current_date)", [w.mog])).toMatch(/not allowed/);
      }
      // the THR accountant reads THR, never MOG
      await as(c, thrAcct.id);
      expect((await report(c, w.thr)).sales.count).toBe(0);
      // the service function and the inner query are closed to signed-in users and anon
      for (const id of [w.owner.id, null]) {
        await as(c, id);
        expect(await errorOf(c, "select morning_report_service($1, current_date, 2)", [w.mog])).toMatch(/permission denied/);
        expect(await errorOf(c, "select _morning_report($1, current_date, 2, true, true, true, true)", [w.mog])).toMatch(/permission denied/);
      }
      await as(c, null);
      expect(await errorOf(c, "select morning_report($1, current_date, 2)", [w.mog])).toMatch(/permission denied/);
    }));

  it("service key (the cron job) reads every section of a branch", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await trade(c, w);
      await asService(c);
      const r = await report(c, w.mog, "morning_report_service");
      expect(r.sales.count).toBe(2);
      expect(r.owing).not.toBeNull();
      expect(r.low_stock).not.toBeNull();
      expect(r.inbox?.unread).toBe(1);
    }));

  it("opened marks: written only through the function, each person sees only their own", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.owner.id);
      await c.query("select mark_morning_read($1, current_date - 1)", [w.mog]);
      await c.query("select mark_morning_read($1, current_date - 1)", [w.mog]); // twice is fine
      expect(await all(c, "select day from morning_report_reads")).toHaveLength(1);
      expect(await errorOf(c, "insert into morning_report_reads (profile_id, branch_id, day) values ($1, $2, current_date)", [w.owner.id, w.mog]))
        .toMatch(/permission denied/);
      expect(await errorOf(c, "delete from morning_report_reads")).toMatch(/permission denied/);
      await as(c, w.acct.id);
      expect(await all(c, "select day from morning_report_reads")).toHaveLength(0);
      await c.query("select mark_morning_read($1, current_date - 1)", [w.mog]);
      expect(await all(c, "select day from morning_report_reads")).toHaveLength(1);
      expect(await errorOf(c, "select mark_morning_read($1, current_date - 1)", [w.thr])).toMatch(/not allowed/);
    }));
});
