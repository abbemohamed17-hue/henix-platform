import { describe, expect, it } from "vitest";
import { all, as, asAdmin, asService, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive } from "./world";

describe("access policies (phase 0)", () => {
  it("a storekeeper in MOG cannot read an NGO or THR row", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      // data in another sales branch
      await asAdmin(c);
      await c.query("insert into customers (branch_id, name) values ($1, 'Other branch customer')", [w.thr]);
      await receive(c, w, [{ product: w.dairy, bags: 5 }], w.owner.id);

      await as(c, w.store.id);
      const staff = await all<{ branch_id: string }>(c, "select branch_id from staff");
      expect(staff.every((s) => s.branch_id === w.mog)).toBe(true);
      expect(staff.some((s) => s.branch_id === w.ngo)).toBe(false);
      expect(await all(c, "select * from customers where branch_id = $1", [w.thr])).toHaveLength(0);
      // owner's receipt in MOG is visible, nothing from THR
      const rec = await all<{ branch_id: string }>(c, "select branch_id from receipts");
      expect(rec.length).toBe(1);
      // cannot write into another branch
      expect(await errorOf(c, "insert into receipts (branch_id) values ($1)", [w.thr])).toMatch(/row-level security/);
    }));

  it("a deactivated user reads nothing", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 5 }], w.owner.id);
      await as(c, w.inactive.id);
      for (const t of ["branches", "staff", "profiles", "products", "receipts", "stock_moves", "orders", "customers"]) {
        expect(await all(c, `select * from ${t}`), t).toHaveLength(0);
      }
      expect(await all(c, "select * from stock_by_product")).toHaveLength(0);
      expect(await errorOf(c, "select create_order_link($1)", [w.mog])).toMatch(/not allowed/);
    }));

  it("a clerk cannot read another person's staff row", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.clerk.id);
      const rows = await all<{ id: string; address: string }>(c, "select id, address from staff");
      expect(rows.map((r) => r.id)).toEqual([w.clerk.staffId]);
      expect(await all(c, "select * from profiles")).toHaveLength(1);
      // and cannot change it, nor invite
      await c.query("update staff set title = 'boss' where id = $1", [w.clerk.staffId]);
      await asAdmin(c);
      expect((await one<{ title: string }>(c, "select title from staff where id = $1", [w.clerk.staffId])).title).toBe("sales_clerk");
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select create_invite('storekeeper', $1, $2)", [w.mog, w.clerk2.staffId])).toMatch(/not allowed/);
    }));

  it("anonymous visitors read nothing", () =>
    inTx(async (c) => {
      await makeWorld(c);
      await as(c, null);
      for (const t of ["branches", "staff", "products", "orders"]) {
        expect(await errorOf(c, `select * from ${t}`), t).toMatch(/permission denied/);
      }
    }));

  it("anonymous visitors cannot call any function", () =>
    inTx(async (c) => {
      await makeWorld(c);
      await asAdmin(c);
      const fns = await c.query(`select p.oid::regprocedure::text as f from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
        and has_function_privilege('anon', p.oid, 'execute')`);
      expect(fns.rows.map((r: { f: string }) => r.f)).toEqual([]);
      await as(c, null);
      expect(await errorOf(c, "select confirm_order(gen_random_uuid())")).toMatch(/permission denied/);
      for (const v of ["current_prices", "stock_available", "stock_by_lot", "stock_by_product"]) {
        expect(await errorOf(c, `select * from ${v}`), v).toMatch(/permission denied/);
      }
    }));

  it("an invite link works once and creates the login with the staff row's branch", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await asAdmin(c);
      const staffId = (await one<{ id: string }>(c,
        "insert into staff (full_name, phone, branch_id) values ('New Clerk', '+252611111111', $1) returning id", [w.mog])).id;
      expect((await one<{ staff_no: string }>(c, "select staff_no from staff where id = $1", [staffId])).staff_no)
        .toMatch(/^EMP-\d{4}$/);

      await as(c, w.owner.id);
      const token = (await one<{ t: string }>(c, "select create_invite('sales_clerk', null, $1) as t", [staffId])).t;
      expect(token.length).toBeGreaterThanOrEqual(40);

      await asAdmin(c);
      const u1 = crypto.randomUUID();
      const u2 = crypto.randomUUID();
      await c.query("insert into auth.users (id) values ($1), ($2)", [u1, u2]);
      await asService(c);
      await c.query("select accept_invite($1, $2, '+252611111111', null)", [token, u1]);
      expect(await errorOf(c, "select accept_invite($1, $2, '+252611111111', null)", [token, u2])).toMatch(/already used/);

      await asAdmin(c);
      const p = await one<{ role: string; branch_id: string; staff_id: string }>(c, "select * from profiles where id = $1", [u1]);
      expect(p).toMatchObject({ role: "sales_clerk", branch_id: w.mog, staff_id: staffId });
      // a logged-in user cannot call accept_invite directly
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select accept_invite($1, $2, null, null)", [token, u2])).toMatch(/permission denied/);
    }));
});

describe("accountant (phase 4)", () => {
  it("without the expenses permission cannot read expenses; with it can", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.clerk.id);
      await c.query("insert into expenses (branch_id, category, amount_minor, currency) values ($1, 'Fuel', 5000, 'USD')", [w.mog]);
      await as(c, w.acct.id);
      expect(await all(c, "select * from expenses")).toHaveLength(0);
      expect(await all(c, "select * from expenses_by_category")).toHaveLength(1); // reports tick
      await as(c, w.acctAll.id);
      expect(await all(c, "select * from expenses")).toHaveLength(1);
    }));

  it("can never write anything", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 20 }]);
      await as(c, w.clerk.id);
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm A', '+25261') as id", [w.mog])).id;
      await as(c, w.acctAll.id);
      const attempts: [string, unknown[]][] = [
        ["insert into expenses (branch_id, category, amount_minor, currency) values ($1, 'Fuel', 100, 'USD')", [w.mog]],
        ["insert into receipts (branch_id) values ($1)", [w.mog]],
        ["insert into products (name, bag_size_kg, import_name) values ('x', 50, 'x')", []],
        ["insert into product_prices (product_id, branch_id, price_minor, currency) values ($1, $2, 1, 'USD')", [w.dairy, w.mog]],
        ["select create_customer($1, 'X')", [w.mog]],
        ["select create_order($1, $2, 'whatsapp', $3::jsonb)", [w.mog, cust, JSON.stringify([{ product_id: w.dairy, bags: 1 }])]],
        ["select post_counter_sale($1, $2::jsonb)", [w.mog, JSON.stringify([{ product_id: w.dairy, bags: 1 }])]],
        ["select record_payment($1, 100, 'cash')", [cust]],
        ["select create_order_link($1)", [w.mog]],
        ["select create_invite('accountant', null, null, 'X', 'x@y.z')", []],
      ];
      for (const [sql, params] of attempts) {
        expect(await errorOf(c, sql, params), sql).not.toBeNull();
      }
      // updates silently match no rows
      await c.query("update customers set name = 'hacked' where id = $1", [cust]);
      await c.query("update profile_permissions set permission = 'stock' where profile_id = $1", [w.acctAll.id]);
      await asAdmin(c);
      expect((await one<{ name: string }>(c, "select name from customers where id = $1", [cust])).name).toBe("Farm A");
    }));

  it("can never read staff addresses or phone numbers, nor the change log", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.acctAll.id);
      expect(await all(c, "select * from staff")).toHaveLength(0);
      expect(await all(c, "select * from audit_log")).toHaveLength(0);
      // reports name the seller but carry no address or phone
      const cols = await all<{ column_name: string }>(c,
        "select column_name from information_schema.columns where table_name in ('sales_lines','sales_by_staff')");
      expect(cols.map((x) => x.column_name)).not.toContain("address");
      expect(cols.map((x) => x.column_name)).not.toContain("phone");
      // only own profile
      expect(await all(c, "select * from profiles")).toHaveLength(1);
    }));

  it("an accountant without the stock tick does not see stock", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 20 }]);
      await as(c, w.acct.id);
      expect(await all(c, "select * from stock_moves")).toHaveLength(0);
      expect(await all(c, "select * from orders")).toHaveLength(0);
      await as(c, w.acctAll.id);
      expect(await all(c, "select * from stock_moves")).toHaveLength(1);
    }));
});

describe("staff names", () => {
  it("clerks and the accountant see who sold, and their department, never addresses or phones", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      for (const u of [w.clerk.id, w.acct.id]) {
        await as(c, u);
        const rows = await all<Record<string, unknown>>(c, "select * from staff_names");
        expect(rows.length).toBeGreaterThanOrEqual(4);
        expect(Object.keys(rows[0]).sort()).toEqual(["branch_id", "department", "full_name", "id", "is_active", "staff_no"]);
        expect(rows.every((r) => r.branch_id === w.mog)).toBe(true);
      }
    }));
});
