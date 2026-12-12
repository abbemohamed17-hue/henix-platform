// Views that are not security_invoker run with their owner's rights, so their WHERE clause is the only
// access rule. For every such view this file checks who sees rows, role by role, against what the base
// tables allow (migration 0042; 0037 had dropped security_invoker and with it the role rule).
import { describe, expect, it } from "vitest";
import { all, as, asAdmin, inTx, one } from "./helpers";
import { makeWorld, receive, user } from "./world";
import type pg from "pg";

async function setup(c: pg.PoolClient) {
  const w = await makeWorld(c);
  await receive(c, w, [{ product: w.dairy, bags: 20 }]);
  // a sold invoice so sales_lines and the reports have rows
  await as(c, w.clerk.id);
  const lines = JSON.stringify([{ product_id: w.dairy, bags: 2 }]);
  await one(c, "select post_counter_sale($1, $2::jsonb, null, 'cash') r", [w.mog, lines]);
  await asAdmin(c);
  const mk = (role: string, name: string, perms?: string[], branch: string | null = w.mog) => user(c, { role, branch, name, perms });
  const extra = {
    hr: await mk("hr", "HR MOG"),
    mechanic: await mk("mechanic", "Mechanic MOG"),
    gate: await mk("gate_clerk", "Gate MOG"),
    prod: await mk("production_operator", "Prod MOG"),
    acctReports: await mk("accountant", "Reports only", ["reports"]),
    acctStock: await mk("accountant", "Stock only", ["stock"]),
    acctMill: await mk("accountant", "Mill only", ["mill"]),
    acctSales: await mk("accountant", "Orders+invoices", ["reports", "orders", "invoices"]),
  };
  return { w, x: extra };
}

const count = async (c: pg.PoolClient, sql: string, args: unknown[] = []) => (await all(c, sql, args)).length;

describe("views that are not security_invoker", () => {
  it("the list of such views is known: a new one must be added to this file", () =>
    inTx(async (c) => {
      const rows = await all<{ v: string }>(c, `select c.relname v from pg_class c where c.relnamespace = 'public'::regnamespace
        and c.relkind = 'v' and not coalesce('security_invoker=true' = any (c.reloptions), false) order by 1`);
      expect(rows.map((r) => r.v)).toEqual([
        "customer_balances", "customer_credit", "customer_crm", "daily_overview", "expenses_by_category", "expenses_by_day", "invoice_status", "leave_balances",
        "raw_stock", "sales_by_channel", "sales_by_day", "sales_by_product", "sales_by_staff",
        "sales_lines", "staff_names", "stock_by_product", "stock_value",
      ]);
    }));

  it("stock_by_product and stock_available show quantities to exactly the people stock_moves shows them to", () =>
    inTx(async (c) => {
      const { w, x } = await setup(c);
      const people: [string, string, boolean][] = [
        ["owner", w.owner.id, true], ["storekeeper", w.store.id, true], ["sales_clerk", w.clerk.id, true],
        ["gate_clerk", x.gate.id, true], ["production_operator", x.prod.id, true],
        ["hr", x.hr.id, false], ["mechanic", x.mechanic.id, false],
        ["accountant reports only", x.acctReports.id, false], ["accountant default ticks (no stock)", w.acct.id, false],
        ["accountant stock tick", x.acctStock.id, true], ["accountant mill tick", x.acctMill.id, true],
        ["accountant all ticks", w.acctAll.id, true],
        ["inactive clerk", w.inactive.id, false], ["clerk of another branch", w.thrClerk.id, false],
      ];
      for (const [label, id, sees] of people) {
        await as(c, id);
        const moves = await count(c, "select 1 from stock_moves where branch_id = $1", [w.mog]);
        const view = await count(c, "select 1 from stock_by_product where branch_id = $1 and bags > 0", [w.mog]);
        const avail = await count(c, "select 1 from stock_available where branch_id = $1 and bags > 0", [w.mog]);
        expect(moves > 0, `${label}: stock_moves`).toBe(sees);
        expect(view > 0, `${label}: stock_by_product`).toBe(sees);
        expect(avail > 0, `${label}: stock_available`).toBe(sees);
        if (!sees) expect(await count(c, "select 1 from stock_by_product where branch_id = $1", [w.mog]), `${label}: no rows at all`).toBe(0);
      }
      // the clerk of the other branch still sees their own branch's (empty) stock
      await as(c, w.thrClerk.id);
      expect(await count(c, "select 1 from stock_by_product where branch_id = $1", [w.thr])).toBeGreaterThan(0);
    }));

  it("raw_stock follows stock_moves for the mill branch", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await asAdmin(c);
      await c.query("insert into materials (name, kind) values ('Maize','grain')");
      const mk = (role: string, perms?: string[], branch: string | null = w.ngo) => user(c, { role, branch, name: role, perms });
      const gate = await mk("gate_clerk"), hr = await mk("hr"), rep = await mk("accountant", ["reports"], w.ngo), mill = await mk("accountant", ["mill"], w.ngo);
      const prod = await mk("production_operator");
      const sup = (await one<{ id: string }>(c, "insert into suppliers (branch_id, name, kind) values ($1,'Trader','trader') returning id", [w.ngo])).id;
      const del = (await one<{ id: string }>(c, "insert into deliveries (branch_id, supplier_id, material_id, gross_kg, tare_kg) select $1, $2, id, 500, 0 from materials limit 1 returning id", [w.ngo, sup])).id;
      await c.query("insert into stock_moves (branch_id, item_type, material_id, delivery_id, qty_kg, reason) select $1, 'raw', id, $2, 500, 'receipt' from materials limit 1", [w.ngo, del]);
      for (const [label, id, sees] of [["gate", gate.id, true], ["production", prod.id, true], ["hr", hr.id, false],
        ["accountant reports only", rep.id, false], ["accountant mill", mill.id, true], ["owner", w.owner.id, true]] as const) {
        await as(c, id);
        expect(await count(c, "select 1 from stock_moves where branch_id = $1", [w.ngo]) > 0, `${label}: stock_moves`).toBe(sees);
        expect(await count(c, "select 1 from raw_stock where branch_id = $1", [w.ngo]) > 0, `${label}: raw_stock`).toBe(sees);
      }
    }));

  it("report views (sales_*, daily_overview, stock_value) follow the reports tick: owner and reports accountants, own branch only", () =>
    inTx(async (c) => {
      const { w, x } = await setup(c);
      const rows = async (id: string, v: string) => { await as(c, id); return count(c, `select 1 from ${v}`); };
      for (const v of ["sales_lines", "sales_by_day", "sales_by_product", "sales_by_staff", "sales_by_channel", "daily_overview", "stock_value"]) {
        for (const id of [w.owner.id, x.acctReports.id, w.acct.id]) expect(await rows(id, v), v).toBeGreaterThan(0);
        for (const id of [x.acctStock.id, x.acctMill.id, w.clerk.id, w.store.id, x.hr.id, x.mechanic.id, w.inactive.id, w.thrClerk.id]) expect(await rows(id, v), v).toBe(0);
      }
    }));

  it("invoice_status and customer_balances follow invoices and the customer_balances tick", () =>
    inTx(async (c) => {
      const { w, x } = await setup(c);
      const rows = async (id: string, v: string) => { await as(c, id); return count(c, `select 1 from ${v}`); };
      for (const id of [w.owner.id, w.clerk.id, w.acct.id]) expect(await rows(id, "invoice_status")).toBeGreaterThan(0);
      for (const id of [x.acctReports.id, x.acctStock.id, w.store.id, x.hr.id, w.inactive.id]) expect(await rows(id, "invoice_status")).toBe(0);
      for (const id of [x.acctReports.id, x.acctStock.id, w.store.id, x.hr.id, w.inactive.id]) expect(await rows(id, "customer_balances")).toBe(0);
    }));

  it("leave_balances: hr and the owner see the branch, everyone else only their own", () =>
    inTx(async (c) => {
      const { w, x } = await setup(c);
      await asAdmin(c);
      await c.query("insert into leave_types (branch_id, name, days_per_year) values ($1, 'Annual', 21)", [w.mog]);
      const rows = async (id: string) => { await as(c, id); return count(c, "select 1 from leave_balances"); };
      expect(await rows(x.hr.id)).toBeGreaterThanOrEqual(5);
      expect(await rows(w.owner.id)).toBeGreaterThanOrEqual(5);
      expect(await rows(w.clerk.id)).toBe(1);
      expect(await rows(x.acctReports.id)).toBe(0);
      expect(await rows(w.inactive.id)).toBe(0);
    }));

  it("expenses_by_category follows the reports tick, not the clerks' own expense rights", () =>
    inTx(async (c) => {
      const { w, x } = await setup(c);
      await as(c, w.owner.id);
      await c.query("insert into expenses (branch_id, category, amount_minor, currency, spent_on) values ($1, 'fuel', 1000, 'USD', current_date)", [w.mog]);
      const rows = async (id: string) => { await as(c, id); return count(c, "select 1 from expenses_by_category"); };
      expect(await rows(w.owner.id)).toBe(1);
      expect(await rows(x.acctReports.id)).toBe(1);
      for (const id of [w.clerk.id, x.hr.id, w.inactive.id, w.thrClerk.id]) expect(await rows(id)).toBe(0);
      await as(c, x.acctReports.id);
      expect(await count(c, "select 1 from expenses_by_day")).toBe(1);
      await as(c, w.clerk.id);
      expect(await count(c, "select 1 from expenses_by_day")).toBe(0);
    }));
});

