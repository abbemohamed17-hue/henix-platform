// The real work from end to end, in a phone-sized browser, with the numbers checked against the
// ledger after every step: loading sheet -> post -> counter sale (double tap) -> order link ->
// confirm -> dispatch -> invoice -> payment -> expense. Runs only against a LOCAL stack.
import fs from "node:fs";
import ExcelJS from "exceljs";
import pg from "pg";
import { expect, test, type Page } from "@playwright/test";
import { TEMPLATE_COLUMNS } from "../../lib/import/loading-sheet";

const DB = process.env.DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const BASE = process.env.APP_URL ?? "http://localhost:3000";
if (!/127\.0\.0\.1|localhost/.test(DB + BASE)) throw new Error("e2e runs against a local stack only");
const { users } = JSON.parse(fs.readFileSync(process.env.E2E_USERS ?? "/tmp/users.json", "utf8"));

const db = new pg.Client({ connectionString: DB });
const q = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows as T[];
const num = async (sql: string, p: unknown[] = []) => Number(Object.values((await q(sql, p))[0] ?? { x: 0 })[0] ?? 0);
// views filter by the signed-in user's branch, so read them as the owner would
async function asOwner<T = Record<string, unknown>>(sql: string, p: unknown[] = []) {
  await db.query("begin");
  try {
    await db.query("select set_config('request.jwt.claims', $1, true), set_config('role', 'authenticated', true)", [JSON.stringify({ sub: users.owner.id, role: "authenticated" })]);
    return (await db.query(sql, p)).rows as T[];
  } finally { await db.query("rollback"); }
}
const numOwner = async (sql: string, p: unknown[] = []) => Number(Object.values((await asOwner(sql, p))[0] ?? { x: 0 })[0] ?? 0);

// one real login per user, then reuse the session: the login rate limit (8 per 15 min) is real
async function login(page: Page, who: string) {
  const file = `/tmp/e2e-state-${who}.json`;
  await page.context().clearCookies();
  if (fs.existsSync(file)) {
    await page.context().addCookies(JSON.parse(fs.readFileSync(file, "utf8")).cookies);
    await page.goto("/");
    if (!new URL(page.url()).pathname.startsWith("/login")) return;
    await page.context().clearCookies();
  }
  await page.goto("/login");
  await page.fill('input[name="id"]', users[who].email);
  await page.fill('input[name="password"]', users[who].password);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login")), page.click('form:has(input[name="password"]) button[type="submit"]')]);
  await page.context().storageState({ path: file });
}

const S: Record<string, string> = {};
let mog = "", dairy = "", layers = "", dairyPrice = 0, layersPrice = 0;
const stock = (p: string) => num("select coalesce(sum(qty_bags),0) from stock_moves where branch_id = $1 and product_id = $2", [mog, p]);

test.beforeAll(async () => {
  await db.connect();
  mog = (await q<{ id: string }>("select id from branches where code = 'MOG'"))[0].id;
  const p = await q<{ id: string; import_name: string; price_minor: number }>(`select p.id, p.import_name, c.price_minor from products p
    join current_prices c on c.product_id = p.id and c.branch_id = $1 where p.import_name in ('Dairy Meal','Layers Mash') and p.bag_size_kg = 70`, [mog]);
  ({ id: dairy, price_minor: dairyPrice } = p.find((x) => x.import_name === "Dairy Meal")!);
  ({ id: layers, price_minor: layersPrice } = p.find((x) => x.import_name === "Layers Mash")!);
  for (const [k, v] of Object.entries(users) as [string, { staffId: string | null }][]) {
    if (v.staffId) S[k] = (await q<{ staff_no: string }>("select staff_no from staff where id = $1", [v.staffId]))[0].staff_no;
  }
});
test.afterAll(async () => { await db.end(); });

test("loading sheet: upload, preview, post; stock rises by exactly the sheet", async ({ page }) => {
  const before = [await stock(dairy), await stock(layers)];
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Load");
  ws.addRow([...TEMPLATE_COLUMNS]);
  const row = (product: string, bags: number, cost: string, batch: string) => {
    const r: Record<string, string | number> = { date_loaded: "2026-12-08", truck_plate: "KDA 123X", driver: "Cabdi Xasan", waybill_ref: `WB-${Date.now()}`,
      product, bag_size_kg: 70, bags, batch_no: batch, cost_per_bag: cost, currency: "USD" };
    return TEMPLATE_COLUMNS.map((c) => r[c] ?? "");
  };
  ws.addRow(row("Dairy Meal", 100, "15.00", `B-${Date.now()}-1`));
  ws.addRow(row("Layers Mash", 40, "16.50", `B-${Date.now()}-2`));
  const file = `/tmp/e2e-sheet-${Date.now()}.xlsx`;
  await wb.xlsx.writeFile(file);

  await login(page, "storekeeper");
  await page.goto("/import");
  await page.setInputFiles('input[name="file"]', file);
  await Promise.all([page.waitForURL(/\/import\/[0-9a-f-]{36}/), page.locator('form:has(input[name="file"]) button[type="submit"]').click()]);
  // nothing moved yet: an import never posts by itself (rule 5)
  expect([await stock(dairy), await stock(layers)]).toEqual(before);
  await Promise.all([page.waitForURL(/\/receipts\/[0-9a-f-]{36}/), page.getByRole("button", { name: "Create receipt" }).click()]);
  expect([await stock(dairy), await stock(layers)]).toEqual(before);
  await page.fill('input[name="staff_no"]', S.storekeeper);
  await page.getByRole("button", { name: "Post: add to stock" }).click();
  await expect(page.locator(".notice.ok, .notice.warn").first()).toBeVisible();
  expect([await stock(dairy), await stock(layers)]).toEqual([before[0] + 100, before[1] + 40]);
});

test("counter sale: a double tap sells once; stock and money match", async ({ page }) => {
  const before = { dairy: await stock(dairy), orders: await num("select count(*) from orders where branch_id = $1", [mog]),
    pays: await num("select coalesce(sum(amount_minor),0) from customer_payments where branch_id = $1", [mog]) };
  await login(page, "clerk");
  await page.goto("/counter");
  const tile = page.locator("button.tile", { hasText: "Dairy Meal 70kg" });
  await tile.click(); await tile.click(); await tile.click();
  const post = page.locator('button[type="submit"]', { hasText: "Take payment and post" });
  await post.dblclick();
  await page.waitForURL(/\/counter\?done=/);
  expect(await stock(dairy)).toBe(before.dairy - 3);
  expect(await num("select count(*) from orders where branch_id = $1", [mog])).toBe(before.orders + 1);
  expect(await num("select coalesce(sum(amount_minor),0) from customer_payments where branch_id = $1", [mog])).toBe(before.pays + 3 * dairyPrice);
});

test("order link -> customer orders without login -> confirm -> dispatch -> invoice -> part payment", async ({ page, browser }) => {
  await login(page, "clerk");
  await page.goto("/links");
  await page.locator('form:has(select[name="customer_id"]) button[type="submit"]').click();
  await page.waitForURL(/new=/);
  const token = (await page.locator(".notice.ok p").first().innerText()).split("/o/")[1].trim();
  expect(token).toMatch(/^[0-9a-f]{64}$/);

  // the customer, on their own phone, no login
  const cust = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const cp = await cust.newPage();
  await cp.goto(`${BASE}/o/${token}`);
  const body = await cp.locator("body").innerText();
  expect(body).not.toMatch(/\b\d+ bags in stock|cost/i); // rule 10: no stock quantities or cost prices
  await cp.fill(`input[name="bags_${layers}"]`, "5");
  await cp.fill('input[name="name"]', "Xamar Farm Cabdiraxmaan Ciise");
  await cp.fill('input[name="phone"]', "0615 123 456");
  await cp.getByRole("button", { name: "Send order" }).dblclick();
  await cp.waitForURL(/ok=/);
  await cust.close();
  const [o] = await q<{ id: string; status: string }>("select o.id, o.status from orders o join order_links l on l.order_id = o.id where l.token = $1", [token]);
  expect(o.status).toBe("new");
  expect(await num("select count(*) from orders o join order_links l on l.order_id = o.id where l.token = $1", [token])).toBe(1);

  const layersBefore = await stock(layers);
  const custId = (await q<{ customer_id: string }>("select customer_id from orders where id = $1", [o.id]))[0].customer_id;
  const balBefore = await numOwner("select coalesce(sum(balance_minor),0) from customer_balances where customer_id = $1", [custId]);
  await page.goto(`/orders/${o.id}`);
  await page.getByRole("button", { name: "Confirm order" }).click();
  await expect.poll(async () => (await q<{ status: string }>("select status from orders where id = $1", [o.id]))[0].status).toBe("confirmed");
  expect(await stock(layers)).toBe(layersBefore); // confirming reserves nothing in the ledger
  await page.goto(`/orders/${o.id}/dispatch`);
  await page.fill('input[name="staff_no"]', S.clerk);
  await page.getByRole("button", { name: "Post dispatch" }).click();
  await expect.poll(() => stock(layers)).toBe(layersBefore - 5);

  const [inv] = await asOwner<{ invoice_id: string; total_minor: string; customer_id: string }>(
    "select invoice_id, total_minor, customer_id from invoice_status where order_id = $1", [o.id]);
  expect(Number(inv.total_minor)).toBe(5 * layersPrice);
  await page.goto(`/orders/${o.id}`);
  await page.locator('select[name="invoice_id"]').selectOption(inv.invoice_id);
  await page.fill('input[name="amount"]', "50.00");
  await page.getByRole("button", { name: "Record payment" }).dblclick();
  await expect(page.locator(".notice.ok")).toBeVisible();
  expect(await num("select count(*) from customer_payments where invoice_id = $1", [inv.invoice_id])).toBe(1);
  expect(await numOwner("select coalesce(sum(balance_minor),0) from customer_balances where customer_id = $1", [custId])).toBe(balBefore + 5 * layersPrice - 5000);
});

test("expense: recorded once, shows in the owner's money", async ({ page }) => {
  const before = await num("select coalesce(sum(amount_minor),0) from expenses where branch_id = $1", [mog]);
  await login(page, "owner");
  await page.goto("/money?tab=expenses");
  await page.fill('input[name="category"]', "Fuel");
  await page.fill('input[name="description"]', "Shidaal baabuurka — Xamar");
  await page.fill('input[name="amount"]', "20.00");
  await page.getByRole("button", { name: "Record expense" }).dblclick();
  await expect(page.locator(".notice.ok")).toBeVisible();
  expect(await num("select coalesce(sum(amount_minor),0) from expenses where branch_id = $1", [mog])).toBe(before + 2000);
  await expect(page.locator("body")).toContainText("Shidaal baabuurka — Xamar");
});

test("the ledger agrees with itself after the whole flow", async () => {
  // every lot balance = its moves; no lot below zero; stock view = sum of moves; balances = invoices - payments
  expect(await numOwner("select count(*) from stock_by_lot where bags < 0")).toBe(0);
  expect(await numOwner(`select count(*) from (select product_id, sum(qty_bags) s from stock_moves where branch_id = $1 and item_type = 'finished' group by 1) m
    full join (select product_id, bags from stock_by_product where branch_id = $1) v using (product_id) where coalesce(m.s,0) <> coalesce(v.bags,0)`, [mog])).toBe(0);
  expect(await numOwner(`select count(*) from customer_balances b where b.balance_minor <>
    (select coalesce(sum(public.invoice_total(i.id)),0) from invoices i where i.customer_id = b.customer_id and not public.invoice_is_void(i.id))
    - (select coalesce(sum(amount_minor),0) from customer_payments p where p.customer_id = b.customer_id)`)).toBe(0);
});

test("owner makes a new easy password for a staff member who forgot theirs; it works and is audited", async ({ page, browser }) => {
  const clerk = users.clerk as { id: string; email: string; staffId: string };
  const auditBefore = await num("select count(*) from audit_log where action = 'password_reset' and row_id = $1", [clerk.id]);
  await login(page, "owner");
  await page.goto(`/staff/${clerk.staffId}`);
  await page.getByRole("button", { name: "Make new password" }).click();
  await expect(page.locator(".notice.ok")).toBeVisible();
  const pw = (await page.locator("p", { hasText: /^[a-z]+-[a-z]+-\d{2}$/ }).first().innerText()).trim();
  expect(pw).toMatch(/^[a-z]+-[a-z]+-\d{2}$/);
  expect(page.url()).not.toContain(pw); // never in a URL
  expect(await num("select count(*) from audit_log where action = 'password_reset' and row_id = $1", [clerk.id])).toBe(auditBefore + 1);
  expect(JSON.stringify(await q("select new from audit_log where action = 'password_reset' and row_id = $1", [clerk.id]))).not.toContain(pw);

  // the clerk logs in with it in a fresh browser
  const ctx2 = await browser.newContext();
  const p2 = await ctx2.newPage();
  await p2.goto("/login");
  await p2.fill('input[name="id"]', clerk.email);
  await p2.fill('input[name="password"]', pw);
  await Promise.all([p2.waitForURL((u) => !u.pathname.startsWith("/login")), p2.click('form:has(input[name="password"]) button[type="submit"]')]);
  await ctx2.close();
  // put the seeded password back: the attack scripts log in as every test user afterwards
  const r = await fetch(`${process.env.SUPABASE_URL}/auth/v1/admin/users/${clerk.id}`, {
    method: "PUT", headers: { apikey: process.env.SERVICE_KEY!, authorization: `Bearer ${process.env.SERVICE_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ password: (users.clerk as { password: string }).password }),
  });
  expect(r.ok).toBe(true);

  // the owner's own login has no such button (they use My account)
  await page.goto(`/staff/${users.owner.staffId}`);
  await expect(page.getByRole("button", { name: "Make new password" })).toHaveCount(0);
});
