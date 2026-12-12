import { describe, expect, it } from "vitest";
import type pg from "pg";
import { all, as, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive } from "./world";

const lines = (...l: [string, number][]) => JSON.stringify(l.map(([product_id, bags]) => ({ product_id, bags })));

/** Move an order back in time (as the database owner, triggers off for this one update). */
async function backdate(c: pg.PoolClient, order: string, daysAgo: number, me: string) {
  await c.query("reset role");
  await c.query("set local session_replication_role = replica");
  await c.query("update orders set ordered_at = now() - make_interval(days => $2) where id = $1", [order, daysAgo]);
  await c.query("set local session_replication_role = origin");
  await as(c, me);
}

type Crm = { orders_count: number; usual_gap_days: number; days_since_last_order: number; next_order_due_on: string;
  usual_bags: number; open_orders: number; next_follow_up_on: string | null; last_contact_at: string | null };

describe("CRM: reorder list and follow-ups", () => {
  it("computes the usual days between orders and when the next order is due", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 200 }]);
      await as(c, w.clerk.id);
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm CRM', '+252611111111', null, null) as id", [w.mog])).id;
      const fresh = (await one<{ id: string }>(c, "select create_customer($1, 'Never bought', null, null, null) as id", [w.mog])).id;
      for (const [days, bags] of [[30, 10], [20, 20], [10, 30]] as const) {
        const o = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb) id", [w.mog, cust, lines([w.dairy, bags])])).id;
        await backdate(c, o, days, w.clerk.id);
      }
      const r = await one<Crm>(c, "select * from customer_crm where customer_id = $1", [cust]);
      expect(r.orders_count).toBe(3);
      expect(r.usual_gap_days).toBe(10);
      expect(r.days_since_last_order).toBe(10);
      expect(r.usual_bags).toBe(20);
      expect(r.open_orders).toBe(3);
      const due = await one<{ d: boolean }>(c, "select next_order_due_on = current_date as d from customer_crm where customer_id = $1", [cust]);
      expect(due.d).toBe(true);
      // a customer with no orders is listed with zero orders; walk-in is never listed
      expect((await one<Crm>(c, "select * from customer_crm where customer_id = $1", [fresh])).orders_count).toBe(0);
      expect((await all(c, "select 1 from customer_crm c join customers x on x.id = c.customer_id where x.is_walk_in")).length).toBe(0);
    }));

  it("logs contacts with a follow-up; a new contact closes the open follow-up", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.clerk.id);
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm F', null, null, null) as id", [w.mog])).id;
      const a = (await one<{ id: string }>(c,
        "select log_customer_contact($1, 'call', 'will_order', 'wants 50 bags Friday', current_date + 3) id", [cust])).id;
      let r = await one<Crm>(c, "select * from customer_crm where customer_id = $1", [cust]);
      expect(r.last_contact_at).not.toBeNull();
      expect((await one<{ ok: boolean }>(c, "select next_follow_up_on = current_date + 3 ok from customer_crm where customer_id = $1", [cust])).ok).toBe(true);

      await c.query("select log_customer_contact($1, 'whatsapp', 'ordered', null, null)", [cust]);
      expect((await one<{ d: string | null }>(c, "select follow_up_done_at d from customer_contacts where id = $1", [a])).d).not.toBeNull();
      r = await one<Crm>(c, "select * from customer_crm where customer_id = $1", [cust]);
      expect(r.next_follow_up_on).toBeNull();

      const b = (await one<{ id: string }>(c, "select log_customer_contact($1, 'note', null, 'call back', current_date) id", [cust])).id;
      await c.query("select finish_follow_up($1)", [b]);
      expect((await one<Crm>(c, "select * from customer_crm where customer_id = $1", [cust])).next_follow_up_on).toBeNull();

      expect(await errorOf(c, "select log_customer_contact($1, 'call', null, null, null)", [cust])).toMatch(/write a note/);
      expect(await errorOf(c, "select log_customer_contact($1, 'call', null, 'x', current_date - 1)", [cust])).toMatch(/follow-up date/);
      expect(await errorOf(c, "select log_customer_contact($1, 'fax', null, 'x', null)", [cust])).toMatch(/unknown contact kind/);
    }));

  it("only owner and sales clerk of the branch see or write; rows change only through the functions", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.clerk.id);
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm P', null, null, null) as id", [w.mog])).id;
      const n = (await one<{ id: string }>(c, "select log_customer_contact($1, 'call', null, 'hello', current_date + 1) id", [cust])).id;
      expect(await errorOf(c, "update customer_contacts set body = 'x' where id = $1", [n])).toMatch(/permission/);
      expect(await errorOf(c, "delete from customer_contacts where id = $1", [n])).toMatch(/permission/);
      expect(await errorOf(c, "insert into customer_contacts (branch_id, customer_id, kind) values ($1, $2, 'note')", [w.mog, cust])).toMatch(/permission/);

      for (const u of [w.store.id, w.thrClerk.id, w.acct.id, w.inactive.id]) {
        await as(c, u);
        expect((await all(c, "select id from customer_contacts where id = $1", [n])).length).toBe(0);
        expect((await all(c, "select customer_id from customer_crm where customer_id = $1", [cust])).length).toBe(0);
        expect(await errorOf(c, "select log_customer_contact($1, 'call', null, 'x', null)", [cust])).toBeTruthy();
        expect(await errorOf(c, "select finish_follow_up($1)", [n])).toBeTruthy();
      }
      await as(c, null);
      expect(await errorOf(c, "select * from customer_crm")).toBeTruthy();
      expect(await errorOf(c, "select * from customer_contacts")).toBeTruthy();

      await as(c, w.owner.id);
      expect((await all(c, "select customer_id from customer_crm where customer_id = $1", [cust])).length).toBe(1);
      await c.query("select finish_follow_up($1)", [n]);
      await c.query("reset role");
      expect((await all(c, "select 1 from audit_log where table_name = 'customer_contacts' and row_id = $1", [n])).length).toBeGreaterThan(0);
    }));
});

describe("CRM: leads, targets and results", () => {
  it("a lead moves through stages and becomes a customer with the first order", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 50 }]);
      await as(c, w.clerk.id);
      const lead = (await one<{ id: string }>(c,
        "select create_lead($1, 'Ali', 'Ali Poultry Ltd', '+252615555555', 'Ali@Farm.so', 'Afgooye', 'referral', 'interested', 'met at market') id", [w.mog])).id;
      let r = await one<{ stage: string; company: string; email: string; assigned_name: string }>(c,
        "select stage, company, email, assigned_name from customer_crm where customer_id = $1", [lead]);
      expect(r).toEqual({ stage: "interested", company: "Ali Poultry Ltd", email: "ali@farm.so", assigned_name: "Clerk MOG" });
      await c.query("update customers set stage = 'ready' where id = $1", [lead]);
      expect(await errorOf(c, "update customers set email = 'not-an-email' where id = $1", [lead])).toBeTruthy();
      expect(await errorOf(c, "select create_lead($1, 'X', null, null, null, null, null, 'customer', null)", [w.mog])).toMatch(/new lead/);
      await c.query("select create_order($1, $2, 'whatsapp', $3::jsonb)", [w.mog, lead, lines([w.dairy, 5])]);
      r = await one(c, "select stage, company, email, assigned_name from customer_crm where customer_id = $1", [lead]);
      expect(r.stage).toBe("customer");
      await as(c, w.store.id);
      expect(await errorOf(c, "select create_lead($1, 'Y', null, null, null, null, null, 'lead', null)", [w.mog])).toBeTruthy();
    }));

  it("only the owner sets targets; results show sales against the target", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 50 }]);
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select set_sales_target($1, current_date, null, 100000)", [w.mog])).toBeTruthy();
      await c.query("select post_counter_sale($1, $2::jsonb)", [w.mog, lines([w.dairy, 2])]);
      await as(c, w.owner.id);
      await c.query("select set_sales_target($1, current_date, null, 100000)", [w.mog]);
      await c.query("select set_sales_target($1, current_date, $2, 40000)", [w.mog, w.clerk.staffId]);
      await c.query("select set_sales_target($1, current_date, null, 120000)", [w.mog]);
      expect((await all(c, "select 1 from sales_targets where branch_id = $1", [w.mog])).length).toBe(2);
      await as(c, w.clerk.id);
      const res = await all<{ staff_id: string | null; sales_minor: string; target_minor: string | null; orders: number }>(c,
        "select * from crm_sales_results($1, current_date)", [w.mog]);
      const branch = res.find((x) => x.staff_id === null)!;
      expect(Number(branch.target_minor)).toBe(120000);
      expect(Number(branch.sales_minor)).toBeGreaterThan(0);
      expect(branch.orders).toBe(1);
      expect(Number(res.find((x) => x.staff_id === w.clerk.staffId)!.target_minor)).toBe(40000);
      expect(await errorOf(c, "update sales_targets set target_minor = 1")).toMatch(/permission/);
      for (const u of [w.store.id, w.thrClerk.id, w.acct.id]) {
        await as(c, u);
        expect((await all(c, "select 1 from sales_targets")).length).toBe(0);
        expect(await errorOf(c, "select * from crm_sales_results($1, current_date)", [w.mog])).toBeTruthy();
      }
    }));
});
