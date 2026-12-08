// Local test logins, one per role, on a LOCAL Supabase stack only (never production).
// Usage: SUPABASE_URL=http://127.0.0.1:54321 SERVICE_KEY=... DB_URL=postgres://... node scripts/seed-local-users.mjs
// Prints JSON: { role: { email, password, id } }.
import pg from "pg";

const URL_ = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
const KEY = process.env.SERVICE_KEY;
const DB = process.env.DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const PASSWORD = process.env.TEST_PASSWORD ?? "Local-Test-2026!";
if (!KEY) throw new Error("SERVICE_KEY missing");
if (!/127\.0\.0\.1|localhost/.test(URL_ + DB)) throw new Error("refusing: this script is for a local stack only");

const db = new pg.Client({ connectionString: DB });
await db.connect();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;

await q("update branches set is_active = true");
let [thr] = await q("select id from branches where code = 'THR'");
if (!thr) [thr] = await q("insert into branches (code, name, kind, currency, is_active) values ('THR','Third test branch','sales','USD',true) returning id");
const br = Object.fromEntries((await q("select code, id from branches")).map((r) => [r.code, r.id]));

const USERS = [
  ["owner", "owner", null, "MOG"],
  ["storekeeper", "storekeeper", "MOG"],
  ["clerk", "sales_clerk", "MOG"],
  ["clerk2", "sales_clerk", "MOG"],
  ["hr", "hr", "MOG"],
  ["gate", "gate_clerk", "NGO"],
  ["operator", "production_operator", "NGO"],
  ["mechanic", "mechanic", "NGO"],
  ["thrclerk", "sales_clerk", "THR"],
  ["inactive", "sales_clerk", "MOG"],
  ["accountant", "accountant", "MOG", null, ["reports", "invoices", "payments", "customer_balances"]],
  ["acct_reports", "accountant", "MOG", null, ["reports"]],
];
const out = {};
for (const [key, role, branch, staffBranch, perms] of USERS) {
  const email = `${key}@local.test`;
  const res = await fetch(`${URL_}/auth/v1/admin/users`, {
    method: "POST", headers: { apikey: KEY, authorization: `Bearer ${KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD, email_confirm: true }),
  });
  let id = (await res.json()).id;
  if (!id) id = (await q("select id from auth.users where email = $1", [email]))[0].id;
  if ((await q("select 1 from profiles where id = $1", [id])).length === 0) {
    let staffId = null;
    if (role !== "accountant") {
      staffId = (await q("insert into staff (full_name, title, phone, branch_id) values ($1,$2,'+252600000000',$3) returning id",
        [`Test ${key}`, role, br[branch ?? staffBranch ?? "MOG"]]))[0].id;
    }
    await q("insert into profiles (id, staff_id, full_name, email, role, branch_id, is_active, locale) values ($1,$2,$3,$4,$5,$6,$7,'en')",
      [id, staffId, `Test ${key}`, email, role, branch ? br[branch] : null, key !== "inactive"]);
    for (const p of perms ?? []) await q("insert into profile_permissions (profile_id, permission) values ($1,$2)", [id, p]);
  }
  const [s] = await q("select staff_id from profiles where id = $1", [id]);
  out[key] = { email, password: PASSWORD, id, role, staffId: s.staff_id };
}
console.log(JSON.stringify({ branches: br, users: out }, null, 1));
await db.end();
