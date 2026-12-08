// Pass 2 attack, straight against the LOCAL Supabase REST API with each role's own token and the
// browser's anon key (what an attacker has). Never run against production.
// Usage: node scripts/attack/rls-api.mjs /tmp/users.json > report.json
import fs from "node:fs";
import pg from "pg";

const API = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
const ANON = process.env.ANON_KEY;
const DB = process.env.DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:55432/postgres";
if (!/127\.0\.0\.1|localhost/.test(API + DB)) throw new Error("local stack only");
const { branches, users } = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));

const db = new pg.Client({ connectionString: DB }); await db.connect();
const tables = (await db.query(`select c.relname t, exists (select 1 from information_schema.columns
   where table_schema='public' and table_name=c.relname and column_name='branch_id') has_branch
  from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','v') order by 1`)).rows;

async function token(u) {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: { apikey: ANON, "content-type": "application/json" },
    body: JSON.stringify({ email: u.email, password: u.password }) });
  return (await r.json()).access_token ?? null;
}
const call = async (tok, method, path, body, prefer = "return=representation") => {
  const r = await fetch(`${API}/rest/v1/${path}`, { method, headers: {
    apikey: ANON, authorization: `Bearer ${tok ?? ANON}`, "content-type": "application/json", prefer }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, body: j };
};

const findings = []; const log = [];
const note = (who, what, result, blocked) => { log.push({ who, what, result, blocked }); if (!blocked) findings.push({ who, what, result }); };

const actors = { anon: null };
for (const [k, u] of Object.entries(users)) actors[k] = await token(u);

// which branches each actor may see
const allowed = (k) => k === "owner" ? null : k === "anon" ? [] : k === "thrclerk" ? [branches.THR]
  : ["gate", "operator", "mechanic"].includes(k) ? [branches.NGO] : k === "inactive" ? [] : [branches.MOG];

for (const [who, tok] of Object.entries(actors)) {
  for (const { t, has_branch } of tables) {
    const r = await call(tok, "GET", `${t}?select=*&limit=1000`);
    if (r.status !== 200) { note(who, `read ${t}`, r.status, true); continue; }
    const rows = Array.isArray(r.body) ? r.body : [];
    const al = allowed(who);
    if (al && has_branch) {
      const foreign = rows.filter((x) => x.branch_id && !al.includes(x.branch_id));
      note(who, `read ${t}: rows of another branch`, foreign.length, foreign.length === 0);
    }
    if (who === "anon" || who === "inactive") note(who, `read ${t}`, rows.length, rows.length === 0);
    if (t === "audit_log" && !["owner"].includes(who) && !who.startsWith("acc")) note(who, "read audit_log", rows.length, rows.length === 0);
  }
  if (who === "owner") continue;
  // writes into another branch
  const other = who === "thrclerk" ? branches.MOG : branches.THR;
  for (const t of ["customers", "expenses", "receipts", "orders", "staff", "invites", "order_links", "stock_counts", "product_prices"]) {
    const ins = await call(tok, "POST", t, { branch_id: other, name: "x", full_name: "x", category: "x", amount_minor: 1, currency: "USD" });
    note(who, `insert ${t} in another branch`, ins.status, ins.status >= 400);
    const upd = await call(tok, "PATCH", `${t}?branch_id=eq.${other}`, { branch_id: other });
    note(who, `update ${t} of another branch`, Array.isArray(upd.body) ? upd.body.length : upd.status, !(Array.isArray(upd.body) && upd.body.length));
    const del = await call(tok, "DELETE", `${t}?branch_id=eq.${other}`);
    note(who, `delete ${t} of another branch`, Array.isArray(del.body) ? del.body.length : del.status, !(Array.isArray(del.body) && del.body.length));
  }
  // append-only and history
  for (const t of ["stock_moves", "audit_log", "customer_payments", "invoices"]) {
    const upd = await call(tok, "PATCH", `${t}?id=not.is.null`, { created_at: "2020-01-01" });
    note(who, `update ${t}`, Array.isArray(upd.body) ? upd.body.length : upd.status, !(Array.isArray(upd.body) && upd.body.length));
    const del = await call(tok, "DELETE", `${t}?id=not.is.null`);
    note(who, `delete ${t}`, Array.isArray(del.body) ? del.body.length : del.status, !(Array.isArray(del.body) && del.body.length));
  }
  // privilege escalation
  const me = users[who];
  if (me) {
    const r1 = await call(tok, "PATCH", `profiles?id=eq.${me.id}`, { role: "owner" });
    note(who, "make myself owner", Array.isArray(r1.body) ? r1.body.length : r1.status, !(Array.isArray(r1.body) && r1.body.length));
    const r2 = await call(tok, "PATCH", `profiles?id=eq.${me.id}`, { branch_id: other });
    note(who, "move myself to another branch", Array.isArray(r2.body) ? r2.body.length : r2.status, !(Array.isArray(r2.body) && r2.body.length));
    const r3 = await call(tok, "POST", "profile_permissions", { profile_id: me.id, permission: "payroll" });
    note(who, "tick a permission for myself", r3.status, r3.status >= 400);
    const r4 = await call(tok, "PATCH", `profiles?id=eq.${me.id}`, { is_active: true });
    note(who, "re-activate myself", Array.isArray(r4.body) ? r4.body.length : r4.status, !(Array.isArray(r4.body) && r4.body.length));
    const r5 = await call(tok, "POST", "rpc/create_invite", { p_role: "owner", p_branch: branches.MOG, p_staff: me.staffId });
    note(who, "invite a new owner", r5.status, r5.status >= 400);
  }
  // service-role-only functions straight from the browser
  for (const [fn, body] of [["public_order_link", { p_token: "x".repeat(64) }], ["accept_invite", { p_token: "x", p_user_id: me?.id ?? "00000000-0000-0000-0000-000000000000", p_phone: null, p_email: null }],
    ["public_shop_order", { p_code: "MOG", p_ref: "", p_name: "a", p_phone: "1", p_lines: [], p_details: "" }], ["rate_limit_hit", { p_key: "x", p_max: 1, p_window_seconds: 1 }],
    ["_record_payment", {}], ["next_doc_number", {}], ["_claim_request", { p_key: crypto.randomUUID(), p_kind: "x" }]]) {
    const r = await call(tok, "POST", `rpc/${fn}`, body);
    note(who, `call ${fn}`, r.status, r.status >= 400);
  }
}
// GraphQL with the anon key
const gq = await fetch(`${API}/graphql/v1`, { method: "POST", headers: { apikey: ANON, "content-type": "application/json" },
  body: JSON.stringify({ query: "{ customersCollection { edges { node { name } } } }" }) });
const gj = await gq.json().catch(() => ({}));
note("anon", "graphql read customers", JSON.stringify(gj).slice(0, 120), !JSON.stringify(gj).includes("secret customer"));
// storage: list private buckets
for (const [who, tok] of [["anon", null], ["clerk", actors.clerk]]) {
  for (const b of ["imports", "staff-docs", "documents"]) {
    const r = await fetch(`${API}/storage/v1/object/list/${b}`, { method: "POST", headers: { apikey: ANON, authorization: `Bearer ${tok ?? ANON}`, "content-type": "application/json" }, body: JSON.stringify({ prefix: "" }) });
    const j = await r.json().catch(() => null);
    note(who, `list bucket ${b}`, `${r.status} ${Array.isArray(j) ? j.length + " files" : ""}`, !(Array.isArray(j) && j.length));
  }
}
console.log(JSON.stringify({ attempts: log.length, blocked: log.filter((l) => l.blocked).length, findings, log }, null, 1));
await db.end();
// by design (docs/02-roles-and-access.md): every signed-in role may read other branches' list prices
const ACCEPTED = /^read (product_prices|product_branch_settings|current_prices)\b/;
const unexpected = findings.filter((f) => !ACCEPTED.test(f.what));
if (unexpected.length) { console.error("NOT BLOCKED:", JSON.stringify(unexpected, null, 1)); process.exit(1); }
