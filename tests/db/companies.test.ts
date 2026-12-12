// F5: several companies in one platform (migration 0071). Company A is the existing world
// (Henix, the default company); company B is a second feed mill with its own branches, logins,
// products and trading. No login of one company may read or write any row of the other.
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { all, as, asAdmin, asService, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive, user, type World } from "./world";

const lines = (...l: [string, number][]) => JSON.stringify(l.map(([product_id, bags]) => ({ product_id, bags })));

type B = Awaited<ReturnType<typeof makeCompanyB>>;

/** Company B: a sales branch and a mill, one login per role, a product with a price, real trading. */
async function makeCompanyB(c: pg.PoolClient) {
  await asAdmin(c);
  const company = (await one<{ id: string }>(c,
    "insert into companies (name, short_name, slug, primary_color) values ('Bravo Mills Ltd', 'Bravo', 'bravo', '#112233') returning id")).id;
  const sales = (await one<{ id: string }>(c,
    "insert into branches (code, name, kind, currency, company_id, whatsapp_number) values ('BRS','Bravo Town','sales','USD',$1,'+254711000000') returning id", [company])).id;
  const mill = (await one<{ id: string }>(c,
    "insert into branches (code, name, kind, currency, company_id) values ('BRM','Bravo Mill','mill','KES',$1) returning id", [company])).id;
  const owner = await user(c, { role: "owner", branch: null, name: "B Owner", staffBranch: sales });
  const store = await user(c, { role: "storekeeper", branch: sales, name: "B Store" });
  const clerk = await user(c, { role: "sales_clerk", branch: sales, name: "B Clerk" });
  // an all-branch accountant has no branch and no staff row: the company is given explicitly
  const acct = { id: crypto.randomUUID() };
  await c.query("insert into auth.users (id, email) values ($1, $2)", [acct.id, `${acct.id}@test.local`]);
  await c.query("insert into profiles (id, full_name, role, branch_id, company_id) values ($1, 'B Accountant', 'accountant', null, $2)", [acct.id, company]);
  for (const p of ["reports", "invoices", "payments", "expenses", "customer_balances", "orders", "stock"]) {
    await c.query("insert into profile_permissions (profile_id, permission) values ($1, $2)", [acct.id, p]);
  }
  const feed = (await one<{ id: string }>(c,
    "insert into products (name, bag_size_kg, import_name, company_id) values ('Bravo Layers 50kg', 50, 'Bravo Layers', $1) returning id", [company])).id;
  await c.query("insert into materials (name, company_id) values ('Bravo maize', $1)", [company]);
  await c.query("insert into product_prices (product_id, branch_id, price_minor, currency, valid_from) values ($1,$2,3000,'USD', now() - interval '1 day')", [feed, sales]);
  await c.query("insert into product_branch_settings (product_id, branch_id, reorder_level_bags) values ($1,$2,5)", [feed, sales]);

  // trading in B, done by B's own logins through the normal functions
  await as(c, store.id);
  const rec = (await one<{ id: string }>(c, "insert into receipts (branch_id) values ($1) returning id", [sales])).id;
  await c.query("insert into receipt_lines (receipt_id, branch_id, product_id, bags_expected, bags_received, cost_per_bag_minor, currency) values ($1,$2,$3,40,40,1800,'USD')",
    [rec, sales, feed]);
  await c.query("select post_receipt($1)", [rec]);
  await as(c, clerk.id);
  const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Bravo Farm', '0622222222') id", [sales])).id;
  const sale = (await one<{ r: { invoice_id: string; order_id: string } }>(c,
    "select post_counter_sale($1, $2::jsonb, $3, null) r", [sales, lines([feed, 3]), cust])).r;
  const order = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb) id", [sales, cust, lines([feed, 2])])).id;
  await c.query("insert into expenses (branch_id, category, amount_minor, currency) values ($1, 'Fuel', 700, 'USD')", [sales]);
  const link = (await one<{ t: string }>(c, "select create_order_link($1, $2) t", [sales, cust])).t;
  const lot = (await one<{ lot_no: string }>(c, "select lot_no from finished_lots where branch_id = $1 limit 1", [sales])).lot_no;
  await asAdmin(c);
  return { company, sales, mill, branches: [sales, mill], owner, store, clerk, acct, feed, cust, sale, order, link, lot };
}

async function both(c: pg.PoolClient) {
  const a = await makeWorld(c);
  await receive(c, a, [{ product: a.dairy, bags: 30 }]);
  await as(c, a.clerk.id);
  const aCust = (await one<{ id: string }>(c, "select create_customer($1, 'Alpha Farm', '0611111111') id", [a.mog])).id;
  await c.query("select post_counter_sale($1, $2::jsonb, $3, null)", [a.mog, lines([a.dairy, 2]), aCust]);
  const aLink = (await one<{ t: string }>(c, "select create_order_link($1, $2) t", [a.mog, aCust])).t;
  const b = await makeCompanyB(c);
  return { a, b, aLink, aBranches: [a.mog, a.ngo, a.thr] };
}

/** Base tables and views of public with a branch_id column. */
async function branchRelations(c: pg.PoolClient) {
  await asAdmin(c);
  return all<{ name: string; kind: string }>(c, `
    select t.table_name as name, t.table_type as kind from information_schema.tables t
    join information_schema.columns col on col.table_schema = t.table_schema and col.table_name = t.table_name and col.column_name = 'branch_id'
    where t.table_schema = 'public' order by 1`);
}

/** Rows of `rel` whose branch is one of `branches` that the current login can see (0 when the relation is not granted). */
async function visible(c: pg.PoolClient, rel: string, branches: string[]) {
  await c.query("savepoint v");
  try {
    const r = await one<{ n: number }>(c, `select count(*)::int n from public.${rel} where branch_id = any($1::uuid[])`, [branches]);
    await c.query("release savepoint v");
    return r.n;
  } catch (e) {
    await c.query("rollback to savepoint v");
    if (/permission denied/.test((e as Error).message)) return 0;
    throw e;
  }
}

const COMPANY_TABLES = ["branches", "products", "materials", "profiles", "invites", "audit_log"];

async function assertSeesNothingOf(c: pg.PoolClient, userId: string, other: { company: string; branches: string[] }, rels: { name: string }[]) {
  await as(c, userId);
  for (const r of rels) expect(await visible(c, r.name, other.branches), `${r.name} as ${userId}`).toBe(0);
  for (const t of COMPANY_TABLES) {
    expect((await one<{ n: number }>(c, `select count(*)::int n from ${t} where company_id = $1`, [other.company])).n, t).toBe(0);
  }
  expect((await one<{ n: number }>(c, "select count(*)::int n from companies where id = $1", [other.company])).n).toBe(0);
  expect((await one<{ n: number }>(c,
    "select count(*)::int n from profile_permissions pp where not exists (select 1 from profiles p where p.id = pp.profile_id)")).n).toBe(0);
}

describe("several companies (F5)", () => {
  it("every table with a branch, and every company table, has the restrictive company wall", () =>
    inTx(async (c) => {
      await asAdmin(c);
      const missing = await all<{ t: string }>(c, `
        select t.table_name t from information_schema.tables t
        where t.table_schema = 'public' and t.table_type = 'BASE TABLE'
          and (exists (select 1 from information_schema.columns x where x.table_schema = 'public' and x.table_name = t.table_name and x.column_name in ('branch_id', 'company_id'))
               or t.table_name = 'profile_permissions')
          and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = t.table_name
                            and p.policyname = 'company_wall' and p.permissive = 'RESTRICTIVE' and p.cmd = 'ALL')
          and t.table_name <> 'doc_numbers'`); // doc_numbers: no policy at all, nobody reads it directly
      expect(missing.map((m) => m.t)).toEqual([]);
      // views that run as their owner never let "all branches" through without the company check
      const views = await all<{ v: string }>(c, `select c.relname v from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'v'
        and pg_get_viewdef(c.oid) ~ 'auth_all_branches\\(\\) AS auth_all_branches\\) OR'`);
      expect(views).toEqual([]);
    }));

  it("existing rows belong to Henix, and Henix logins see Henix exactly as before", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await asAdmin(c);
      const henix = (await one<{ id: string }>(c, "select id from companies where slug = 'henix'")).id;
      expect((await one<{ n: number }>(c, "select count(*)::int n from branches where company_id <> $1", [henix])).n).toBe(0);
      expect((await one<{ n: number }>(c, "select count(*)::int n from products where company_id <> $1", [henix])).n).toBe(0);
      await as(c, w.owner.id);
      expect(await all(c, "select name, short_name, primary_color from companies")).toEqual([{ name: "Henix Feeds", short_name: "Henix", primary_color: "#1F5132" }]);
      expect((await all(c, "select id from branches")).length).toBe(3);
    }));

  it("no login of company A reads any row of company B, and the other way round (every role, every table and view)", () =>
    inTx(async (c) => {
      const { a, b } = await both(c);
      const rels = await branchRelations(c);
      // the check means something: B has rows in many tables
      await asAdmin(c);
      let filled = 0;
      for (const r of rels) if (await visible(c, r.name, b.branches) > 0) filled++;
      expect(filled).toBeGreaterThanOrEqual(15);

      const aUsers = [a.owner, a.store, a.clerk, a.clerk2, a.thrClerk, a.inactive, a.acct, a.acctAll];
      for (const u of aUsers) await assertSeesNothingOf(c, u.id, b, rels);
      for (const u of [b.owner, b.store, b.clerk, b.acct]) {
        await assertSeesNothingOf(c, u.id, { company: (await companyOf(c, a.mog)), branches: [a.mog, a.ngo, a.thr] }, rels);
      }
      // ...while each still sees its own company
      await as(c, b.owner.id);
      expect((await all(c, "select id from orders")).length).toBe(2);
      expect((await all<{ code: string }>(c, "select code from branches order by code")).map((x) => x.code)).toEqual(["BRM", "BRS"]);
      await as(c, b.acct.id);
      expect((await all(c, "select * from sales_lines")).length).toBe(1);
      await as(c, a.owner.id);
      expect((await all(c, "select id from orders")).length).toBe(1);
    }));

  it("company A cannot write into company B: tables, functions and references", () =>
    inTx(async (c) => {
      const { a, b } = await both(c);
      const rels = (await branchRelations(c)).filter((r) => r.kind === "BASE TABLE");
      for (const u of [a.owner, a.clerk, a.store, a.acctAll]) {
        await as(c, u.id);
        for (const r of rels) {
          // updates and deletes find nothing (or are not granted at all)
          for (const sql of [`update public.${r.name} set branch_id = branch_id where branch_id = any($1::uuid[])`,
                             `delete from public.${r.name} where branch_id = any($1::uuid[])`]) {
            await c.query("savepoint w");
            try {
              const res = await c.query(sql, [b.branches]);
              expect(res.rowCount, `${sql} as ${u.id}`).toBe(0);
              await c.query("release savepoint w");
            } catch (e) {
              await c.query("rollback to savepoint w");
              expect((e as Error).message).toMatch(/permission denied|not allowed|append-only|cannot|never|forbid|no delete|not be/i);
            }
          }
        }
      }
      await as(c, a.owner.id);
      const rls = /row-level security|not allowed|another company|permission denied/;
      for (const [sql, p] of [
        ["insert into customers (branch_id, name) values ($1, 'x')", [b.sales]],
        ["insert into receipts (branch_id) values ($1)", [b.sales]],
        ["insert into expenses (branch_id, category, amount_minor, currency) values ($1, 'Fuel', 1, 'USD')", [b.sales]],
        ["insert into staff (full_name, branch_id) values ('Spy', $1)", [b.sales]],
        ["insert into branches (code, name, kind, currency, company_id) values ('ZZZ', 'z', 'sales', 'USD', $1)", [b.company]],
        ["insert into products (name, bag_size_kg, import_name, company_id) values ('x', 50, 'x', $1)", [b.company]],
        ["update branches set company_id = $1 where id = $2", [b.company, a.thr]],
        ["update staff set branch_id = $1 where id = $2", [b.sales, a.clerk.staffId]],
        ["select create_order_link($1)", [b.sales]],
        ["select create_customer($1, 'x', '0612345678')", [b.sales]],
        ["select create_order($1, $2, 'whatsapp', $3::jsonb)", [b.sales, b.cust, lines([b.feed, 1])]],
        ["select post_dispatch($1)", [b.order]],
        ["select confirm_order($1)", [b.order]],
        ["select record_payment($1, 100, 'cash', $2)", [b.cust, b.sale.invoice_id]],
        ["select create_invite('sales_clerk', $1, $2)", [b.sales, b.clerk.staffId]],
        ["select create_invite('storekeeper', null, $1)", [b.store.staffId]],
        ["select set_permissions($1, '{reports}')", [b.acct.id]],
        ["select set_quality_limits('product', $1, 12, null, null)", [b.feed]],
        ["select trace_lot($1)", [b.lot]],
        // references into B from A's own branch
        ["insert into product_prices (product_id, branch_id, price_minor, currency, valid_from) values ($1, $2, 1, 'USD', now())", [b.feed, a.mog]],
        ["select create_order($1, (select id from customers where branch_id = $1 limit 1), 'whatsapp', $2::jsonb)", [a.mog, lines([b.feed, 1])]],
      ] as [string, unknown[]][]) {
        expect(await errorOf(c, sql, p) ?? `no error: ${sql}`, sql).toMatch(new RegExp(`${rls.source}|not found|required|unknown|no price|not sold`, "i"));
      }
      // nothing of B changed
      await asAdmin(c);
      expect((await one<{ n: number }>(c, "select count(*)::int n from orders where branch_id = $1", [b.sales])).n).toBe(2);
      expect((await one<{ c: string }>(c, "select company_id c from branches where id = $1", [a.thr])).c).not.toBe(b.company);
    }));

  it("public links and branding never cross companies", () =>
    inTx(async (c) => {
      const { b, aLink } = await both(c);
      await asService(c);
      const bView = (await one<{ v: { branch: { name: string } } }>(c, "select public_order_link($1) v", [b.link])).v;
      expect(bView.branch.name).toBe("Bravo Town");
      const aView = (await one<{ v: { branch: { name: string }; products: { name: string }[] } }>(c, "select public_order_link($1) v", [aLink])).v;
      expect(aView.branch.name).toBe("Mogadishu");
      expect(JSON.stringify(aView)).not.toMatch(/Bravo/);
      expect(JSON.stringify(bView)).not.toMatch(/Dairy|Layers Mash|Mogadishu/);

      const brand = async (k: string, key: string) => (await one<{ b: Record<string, string> | null }>(c, "select public_brand($1, $2) b", [k, key])).b;
      expect(await brand("order", b.link)).toMatchObject({ name: "Bravo Mills Ltd", short_name: "Bravo", primary_color: "#112233" });
      expect(await brand("order", aLink)).toMatchObject({ name: "Henix Feeds", short_name: "Henix" });
      expect(await brand("shop", "brs")).toMatchObject({ short_name: "Bravo" });
      expect(await brand("shop", "MOG")).toMatchObject({ short_name: "Henix" });
      expect(Object.keys((await brand("shop", "MOG"))!).sort()).toEqual(["accent_color", "logo_url", "name", "phone", "primary_color", "short_name", "whatsapp"]);
      expect(await brand("order", "x".repeat(48))).toBeNull();
      expect(await brand("nonsense", b.link)).toBeNull();
      // shop pages of a code list only that branch's company products
      const shop = JSON.stringify((await one<{ s: unknown }>(c, "select public_shop('BRS') s")).s);
      expect(shop).toMatch(/Bravo Layers/);
      expect(shop).not.toMatch(/Dairy|Layers Mash/);
      // logged-in users and visitors cannot call the brand or platform functions
      await as(c, b.owner.id);
      expect(await errorOf(c, "select public_brand('shop', 'MOG')")).toMatch(/permission denied/);
      expect(await errorOf(c, "select platform_create_company('x','x','xx','USD','XXX','x','sales','x')")).toMatch(/permission denied/);
      await as(c, null);
      expect(await errorOf(c, "select public_brand('shop', 'MOG')")).toMatch(/permission denied/);
    }));

  it("the platform admin creates a company with its first branch and owner invite; that owner lives in the new company only", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await asService(c);
      const r = (await one<{ r: { company_id: string; branch_id: string; staff_id: string; invite_token: string } }>(c,
        `select platform_create_company('Charlie Feeds', 'Charlie', 'charlie', 'USD', 'chx', 'Charlie Town', 'sales',
           'Charlie Owner', '+254722000000', null, null, '#224466', null, '+254722000001', '+254722000001') r`)).r;
      expect(r.invite_token.length).toBeGreaterThanOrEqual(40);
      expect((await one<{ b: { short_name: string; primary_color: string } }>(c, "select public_brand('invite', $1) b", [r.invite_token])).b)
        .toMatchObject({ short_name: "Charlie", primary_color: "#224466" });
      const u = crypto.randomUUID();
      await asAdmin(c);
      await c.query("insert into auth.users (id) values ($1)", [u]);
      await asService(c);
      await c.query("select accept_invite($1, $2, '+254722000000', null)", [r.invite_token, u]);
      await asAdmin(c);
      expect(await one(c, "select role, company_id, branch_id from profiles where id = $1", [u])).toEqual({ role: "owner", company_id: r.company_id, branch_id: null });
      await as(c, u);
      expect((await all<{ code: string }>(c, "select code from branches")).map((x) => x.code)).toEqual(["CHX"]);
      expect(await all(c, "select id from profiles where id <> $1", [u])).toEqual([]);
      // the new owner works in its own branch and nowhere else
      const t = (await one<{ t: string }>(c, "select create_order_link($1) t", [r.branch_id])).t;
      expect(t.length).toBeGreaterThanOrEqual(40);
      expect(await errorOf(c, "select create_order_link($1)", [w.mog])).toMatch(/not allowed/);
      // each company keeps its own last owner, even though Henix has an owner too
      expect(await errorOf(c, "update profiles set is_active = false where id = $1", [u])).toMatch(/one active owner/);
      // its own settings
      await c.query("select set_company_settings('Charlie Feeds Ltd', 'Charlie', 'https://example.com/logo.png', '#000000', '#ffffff', null, null)");
      await as(c, w.owner.id);
      expect((await one<{ name: string }>(c, "select name from companies")).name).toBe("Henix Feeds");
      // not callable without the service key
      await asAdmin(c);
      await c.query(`select set_config('request.jwt.claims', '{"role":"authenticated"}', true)`);
      expect(await errorOf(c, "select platform_create_company('x','x','xx','USD','XXY','x','sales','x')")).toMatch(/not allowed/);
    }));

  it("only an active owner changes the company settings, and they are checked", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select set_company_settings('X', 'X', null, '#000000', '#000000', null, null)")).toMatch(/not allowed/);
      expect(await errorOf(c, "update companies set name = 'X'")).toMatch(/permission denied/);
      await as(c, w.owner.id);
      expect(await errorOf(c, "select set_company_settings('Henix Feeds', 'Henix', 'http://x', '#1F5132', '#F2C14E', null, null)")).toMatch(/check constraint/);
      expect(await errorOf(c, "select set_company_settings('Henix Feeds', 'Henix', null, 'green', '#F2C14E', null, null)")).toMatch(/check constraint/);
      await c.query("select set_company_settings('Henix Feeds Ltd', 'Henix', null, '#1f5132', '#F2C14E', '+254700000000', '+254700000000')");
      expect(await one(c, "select name, logo_url, primary_color, phone from companies")).toEqual(
        { name: "Henix Feeds Ltd", logo_url: null, primary_color: "#1F5132", phone: "+254700000000" });
      await asAdmin(c);
      expect((await all(c, "select 1 from audit_log where table_name = 'companies' and action = 'update'")).length).toBe(1);
    }));
});

async function companyOf(c: pg.PoolClient, branch: string) {
  await asAdmin(c);
  return (await one<{ c: string }>(c, "select company_id c from branches where id = $1", [branch])).c;
}

export type { World, B };
