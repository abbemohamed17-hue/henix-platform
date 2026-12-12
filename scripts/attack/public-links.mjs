// Attacks on the public order link over HTTP, LOCAL stack only: guessing tokens, expired and revoked
// links, data on the page, flooding the view and submit rate limits, oversized and hostile input.
import crypto from "node:crypto"; import pg from "pg"; import { chromium } from "playwright";
const BASE = process.env.APP_URL ?? "http://localhost:3000";
const DB = process.env.DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:55432/postgres";
if (!/127\.0\.0\.1|localhost/.test(BASE + DB)) throw new Error("local only");
const db = new pg.Client({ connectionString: DB }); await db.connect();
const q = async (s, p = []) => (await db.query(s, p)).rows;
const results = []; const rec = (attack, blocked, detail) => { results.push({ attack, blocked, detail }); console.log(blocked ? "BLOCKED" : "OPEN   ", attack, "-", detail); };
let ipSeq = 0; // a fresh client per check, so one limit does not hide another; never reused (a random pick could land on the flooded client)
const ip = () => { ipSeq++; return `198.51.${100 + Math.floor(ipSeq / 250)}.${(ipSeq % 250) + 1}`; };
const get = async (path, xff = ip()) => { const r = await fetch(BASE + path, { headers: { "x-forwarded-for": xff } }); return { status: r.status, body: await r.text() }; };
await q("delete from rate_limit_hits");

const [mog] = await q("select id from branches where code='MOG'");
const [cust] = await q("select id, name, phone from customers where branch_id=$1 order by created_at limit 1", [mog.id]);
const [other] = await q("select name from customers where branch_id=$1 and id<>$2 order by created_at limit 1", [mog.id, cust.id]);
const mk = async (extra) => (await q(`insert into order_links (branch_id, token, customer_id, expires_at, revoked_at, created_by_staff_id) values ($1, encode(extensions.gen_random_bytes(32),'hex'), $2, $3, $4, (select id from staff where branch_id=$1 order by created_at limit 1)) returning token`,
  [mog.id, cust.id, extra.expires ?? new Date(Date.now() + 7 * 864e5).toISOString(), extra.revoked ?? null]))[0].token;
const live = await mk({}); const expired = await mk({ expires: new Date(Date.now() - 864e5).toISOString() }); const revoked = await mk({ revoked: new Date().toISOString() });

// 1. guessing: 200 random tokens, plus short, SQL-ish and path-ish ones
const guesses = [...Array(200)].map(() => crypto.randomBytes(32).toString("hex")).concat(["1", "' or 1=1--", "%27%20or%201%3D1--", "..%2F..%2Fetc%2Fpasswd", "a".repeat(5000)]);
let hits = 0; const shapes = new Set();
for (const g of guesses) { const r = await get(`/o/${g}`); if (/Send order/.test(r.body)) hits++; shapes.add(r.status + ":" + (/expired|no longer/i.test(r.body) ? "expired-msg" : "other")); }
rec("guess 205 tokens (random, SQL, path, 5000 chars)", hits === 0, `${hits} opened an order form; responses: ${[...shapes].join(", ")}`);
const e = await get(`/o/${expired}`), v = await get(`/o/${revoked}`), n = await get(`/o/${crypto.randomBytes(32).toString("hex")}`);
rec("expired link", !/Send order/.test(e.body), `form shown: ${/Send order/.test(e.body)}`);
rec("revoked link", !/Send order/.test(v.body), `form shown: ${/Send order/.test(v.body)}`);
const strip = (s) => s.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
rec("unknown vs expired vs revoked look the same (no oracle)", strip(n.body).length > 0 && /expired|no longer/i.test(strip(n.body)) === /expired|no longer/i.test(strip(v.body)), "same message class");

// 2. what a valid link shows
const l = await get(`/o/${live}`); const txt = strip(l.body);
const leaks = [];
if (/cost/i.test(txt)) leaks.push("cost");
if (/\b\d+\s*bags? (in stock|left|available)/i.test(txt)) leaks.push("stock quantity");
if (other && txt.includes(other.name)) leaks.push("another customer's name");
if (cust.phone && txt.includes(cust.phone)) leaks.push("customer phone");
if (/service_role|SUPABASE_SERVICE|eyJhbGciOi/.test(l.body)) leaks.push("key material");
rec("valid link page: no cost, stock, other customers, keys", leaks.length === 0, leaks.join(", ") || "none found");

// 3. view flood: same client, 130 views of the valid link; limit is 120 per 10 min
const flooder = ip(); let limited = 0;
for (let i = 0; i < 130; i++) { const r = await get(`/o/${live}`, flooder); if (/Too many/i.test(r.body)) limited++; }
rec("flood 130 views from one client", limited >= 10, `${limited} of 130 answered 'too many'`);

// 4. hostile submit through the real form (browser checks removed): bad bag values, 10k-char name,
// 500-char phone, HTML in the name. Each try uses a fresh link and a fresh client.
const b = await chromium.launch();
async function submit(token, bags, name, phone, xff = ip()) {
  const ctx = await b.newContext({ extraHTTPHeaders: { "x-forwarded-for": xff } });
  await ctx.route((u) => !/localhost|127\.0\.0\.1/.test(u.toString()), (r) => r.abort());
  const p = await ctx.newPage(); let alerted = false; p.on("dialog", (d) => { alerted = true; d.dismiss(); });
  await p.goto(`${BASE}/o/${token}`);
  const n = (await p.$$eval('input[name^="bags_"]', (a) => a.filter((x) => !x.disabled).map((x) => x.name)))[0];
  if (!n) throw new Error(`no bag input on /o/ page for client ${xff}: ${(await p.locator("body").innerText()).slice(0, 200)}`);
  await p.evaluate(({ n, v }) => { for (const i of document.querySelectorAll("input")) { i.removeAttribute("maxlength"); i.removeAttribute("pattern"); i.removeAttribute("required"); } document.querySelector(`input[name="${n}"]`).value = v; }, { n, v: bags });
  await p.fill('input[name="name"]', name); await p.fill('input[name="phone"]', phone);
  await Promise.all([p.waitForURL(/err=|ok=/, { timeout: 10000 }).catch(() => {}), p.getByRole("button", { name: "Send order" }).click()]);
  const msg = (await p.locator(".notice").allInnerTexts()).join(" ");
  await p.goto(`${BASE}/o/${token}`); await p.waitForTimeout(300); await ctx.close();
  const [o] = await q("select o.public_name, (select sum(bags) from order_lines where order_id=o.id) bags from order_links l join orders o on o.id=l.order_id where l.token=$1", [token]);
  return { msg, o, alerted };
}
const XSS = "<img src=x onerror=alert(1)><script>alert(2)</script>";
for (const [val, label] of [["-5", "negative"], ["1.5", "fraction"], ["99999999999", "huge"], ["1e3", "exponent"], ["abc", "text"], ["0", "zero"]]) {
  const r = await submit(await mk({}), val, XSS + "X".repeat(10000), "0".repeat(500));
  rec(`submit bags=${label} with 10k-char name and 500-char phone`, !r.o, r.o ? `ORDER MADE: ${r.o.bags} bags` : `refused: "${r.msg.slice(0, 60)}"`);
}
const good = await submit(await mk({}), "2", XSS + "X".repeat(10000), "0612 000 111");
rec("valid order with HTML in a 10k-char name: stored capped, never run", !!good.o && good.o.public_name.length <= 120 && !good.alerted,
  good.o ? `stored ${good.o.public_name.length} chars, alert fired: ${good.alerted}` : `no order: ${good.msg.slice(0, 60)}`);
// 5. submit flood: one client, one link, 7 tries; limits are 5 per link and 10 per client per 10 minutes
const flood = await mk({}); const fx = ip(); const msgs = [];
for (let i = 0; i < 7; i++) msgs.push((await submit(flood, "abc", "Flood", "0612", fx)).msg);
rec("7 submits on one link from one client", msgs.slice(5).every((m) => /Too many/.test(m)), `answers 6 and 7: ${msgs.slice(5).map((m) => m.slice(0, 20)).join(" / ")}`);
const live3 = flood;
await b.close();
const [{ c }] = await q("select count(*)::int c from orders o join order_links l on l.order_id=o.id where l.token = any($1)", [[expired, revoked, live3]]);
rec("no order was created on expired, revoked or flooded links", c === 0, `${c} orders`);
console.log(JSON.stringify({ tried: results.length, blocked: results.filter((r) => r.blocked).length }));
(await import("node:fs")).writeFileSync("/tmp/attack-public.json", JSON.stringify(results, null, 1));
await db.end();
if (results.some((r) => !r.blocked)) process.exit(1);
