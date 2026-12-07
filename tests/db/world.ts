import type pg from "pg";
import { asAdmin, one } from "./helpers";

export type World = Awaited<ReturnType<typeof makeWorld>>;

const uid = () => crypto.randomUUID();

export async function user(c: pg.PoolClient, o: {
  role: string; branch: string | null; name: string; staffBranch?: string; active?: boolean; perms?: string[];
}) {
  const id = uid();
  await c.query("insert into auth.users (id, email) values ($1, $2)", [id, `${id}@test.local`]);
  let staffId: string | null = null;
  if (o.role !== "accountant") {
    staffId = (await one<{ id: string }>(c,
      "insert into staff (full_name, title, address, phone, branch_id) values ($1, $2, 'Secret street 1', '+252600000000', $3) returning id",
      [o.name, o.role, o.staffBranch ?? o.branch])).id;
  }
  await c.query(
    "insert into profiles (id, staff_id, full_name, role, branch_id, is_active) values ($1, $2, $3, $4, $5, $6)",
    [id, staffId, o.name, o.role, o.branch, o.active ?? true]);
  for (const p of o.perms ?? []) {
    await c.query("insert into profile_permissions (profile_id, permission) values ($1, $2)", [id, p]);
  }
  return { id, staffId };
}

/** Two branches, one user per role, two products with prices. Created as the database owner. */
export async function makeWorld(c: pg.PoolClient) {
  await asAdmin(c);
  const mog = (await one<{ id: string }>(c,
    "insert into branches (code, name, kind, currency, whatsapp_number) values ('MOG','Mogadishu','sales','USD','+252610000000') returning id")).id;
  const ngo = (await one<{ id: string }>(c,
    "insert into branches (code, name, kind, currency, is_active) values ('NGO','Ngong','mill','KES', false) returning id")).id;
  // a second sales branch so cross-branch tests are about sales data
  const thr = (await one<{ id: string }>(c,
    "insert into branches (code, name, kind, currency) values ('THR','Third','sales','USD') returning id")).id;

  // staff rows of NGO so "cannot read NGO row" has something to hide
  await c.query("insert into staff (full_name, branch_id, phone, address) values ('Ngong miller', $1, '+254700000000', 'Ngong road')", [ngo]);

  const owner = await user(c, { role: "owner", branch: null, name: "Owner", staffBranch: mog });
  const store = await user(c, { role: "storekeeper", branch: mog, name: "Store MOG" });
  const clerk = await user(c, { role: "sales_clerk", branch: mog, name: "Clerk MOG" });
  const clerk2 = await user(c, { role: "sales_clerk", branch: mog, name: "Clerk Two" });
  const thrClerk = await user(c, { role: "sales_clerk", branch: thr, name: "Clerk THR" });
  const inactive = await user(c, { role: "sales_clerk", branch: mog, name: "Gone", active: false });
  const acct = await user(c, { role: "accountant", branch: mog, name: "Accountant",
    perms: ["reports", "invoices", "payments", "customer_balances"] });
  const acctAll = await user(c, { role: "accountant", branch: mog, name: "Accountant all",
    perms: ["reports", "invoices", "payments", "expenses", "customer_balances", "orders", "stock"] });

  const dairy = (await one<{ id: string }>(c,
    "insert into products (name, name_so, bag_size_kg, import_name) values ('Dairy Meal 70kg','Quudka Lo''da 70kg',70,'Dairy Meal') returning id")).id;
  const layers = (await one<{ id: string }>(c,
    "insert into products (name, name_so, bag_size_kg, import_name) values ('Layers Mash 50kg','Quudka Digaagga 50kg',50,'Layers Mash') returning id")).id;
  for (const [p, price] of [[dairy, 2500], [layers, 2000]] as const) {
    await c.query("insert into product_prices (product_id, branch_id, price_minor, currency, valid_from) values ($1,$2,$3,'USD', now() - interval '1 day')", [p, mog, price]);
    await c.query("insert into product_prices (product_id, branch_id, price_minor, currency, valid_from) values ($1,$2,$3,'USD', now() - interval '1 day')", [p, thr, price]);
    await c.query("insert into product_branch_settings (product_id, branch_id, reorder_level_bags) values ($1,$2,10)", [p, mog]);
  }
  return { mog, ngo, thr, owner, store, clerk, clerk2, thrClerk, inactive, acct, acctAll, dairy, layers };
}

/** Receive bags into MOG as the storekeeper and post. Returns the receipt id. */
export async function receive(c: pg.PoolClient, w: World, lines: { product: string; bags: number; cost?: number }[], userId = w.store.id) {
  const { as } = await import("./helpers");
  await as(c, userId);
  const r = (await one<{ id: string }>(c, "insert into receipts (branch_id) values ($1) returning id", [w.mog])).id;
  for (const l of lines) {
    await c.query(
      "insert into receipt_lines (receipt_id, branch_id, product_id, bags_expected, bags_received, cost_per_bag_minor, currency) values ($1,$2,$3,$4,$4,$5,'USD')",
      [r, w.mog, l.product, l.bags, l.cost ?? 1500]);
  }
  await c.query("select post_receipt($1)", [r]);
  return r;
}
