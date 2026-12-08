// Pass 1 crawler: logs in as each role, follows every same-site link it can see (menus, tabs,
// filters, list rows) up to a page budget, at phone width (390 px) and desktop width (1280 px).
// Records HTTP errors, crashes, console errors, horizontal overflow on the phone, and text that
// should never reach a person (undefined, NaN, [object Object], raw dictionary keys, lorem, TODO).
// Read-only: it only follows links (GET) and never submits a form. Local stack only.
import fs from "node:fs";
import { chromium } from "playwright";

const BASE = process.env.APP_URL ?? "http://localhost:3000";
if (!/localhost|127\.0\.0\.1/.test(BASE)) throw new Error("local app only");
const { users } = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const roles = (process.argv[3] ?? "owner,storekeeper,clerk,accountant,acct_reports,hr,gate,operator,mechanic").split(",");
const BUDGET = Number(process.env.BUDGET ?? 120);
const BAD_TEXT = /\bundefined\b|\bNaN\b|\[object Object\]|\blorem\b|\bTODO\b|coming soon|\b[a-z]+\.[a-z_]+\.[a-z_]+\b(?=\s*$)|^\s*[a-z]+\.[a-z_]{3,}\s*$/im;
const SKIP = /\/logout|\/api\/pdf|\/sheet$|\/export|\/template|\/print$|signout|\.xlsx|\/hr\/doc\//;

const browser = await chromium.launch();
const out = [];
for (const role of roles) {
  const u = users[role];
  for (const width of [390, 1280]) {
    const ctx = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 } });
    // outside hosts (product photos on henixgroup.co.ke) are not under test and may be unreachable
    await ctx.route((u) => !/^https?:\/\/(localhost|127\.0\.0\.1)/.test(u.toString()), (r) => r.abort());
    const page = await ctx.newPage();
    const consoleErrors = [];
    page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 200)); });
    page.on("pageerror", (e) => consoleErrors.push("pageerror: " + e.message.slice(0, 200)));
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="id"]', u.email);
    await page.fill('input[name="password"]', u.password);
    await Promise.all([page.waitForURL((x) => !x.pathname.startsWith("/login"), { timeout: 15000 }).catch(() => {}), page.click('button[type="submit"]')]);
    const seen = new Set(); const queue = ["/"];
    while (queue.length && seen.size < BUDGET) {
      const path = queue.shift();
      if (seen.has(path)) continue; seen.add(path);
      consoleErrors.length = 0;
      const t0 = Date.now();
      let status = 0;
      try { const r = await page.goto(BASE + path, { waitUntil: "load", timeout: 20000 }); await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {}); status = r?.status() ?? 0; }
      catch (e) { out.push({ role, width, path, problem: "navigation failed: " + e.message.slice(0, 120) }); continue; }
      const ms = Date.now() - t0;
      const finalPath = new URL(page.url()).pathname + new URL(page.url()).search;
      let text = "";
      try { text = await page.evaluate(() => document.body.innerText); }
      catch { await page.waitForLoadState("load").catch(() => {}); text = await page.evaluate(() => document.body.innerText).catch(() => ""); }
      const problems = [];
      if (status >= 400) problems.push(`HTTP ${status}`);
      if (/Something went wrong|Application error|Internal Server Error/.test(text)) problems.push("error page");
      const bad = text.split("\n").filter((l) => BAD_TEXT.test(l)).slice(0, 3);
      if (bad.length) problems.push("bad text: " + bad.join(" | ").slice(0, 200));
      if (width === 390) {
        const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth).catch(() => 0);
        if (over > 4) problems.push(`horizontal overflow ${over}px`);
      }
      if (consoleErrors.length) problems.push("console: " + consoleErrors.slice(0, 2).join(" | "));
      out.push({ role, width, path, finalPath, status, ms, problems });
      if (process.env.OUT) fs.appendFileSync(process.env.OUT, JSON.stringify(out.at(-1)) + "\n");
      if (width === 1280 || seen.size < BUDGET) {
        const links = await page.$$eval("a[href]", (as) => as.map((a) => a.getAttribute("href"))).catch(() => []);
        for (const h of links) {
          if (!h || !h.startsWith("/") || h.startsWith("//") || SKIP.test(h)) continue;
          const p = h.split("#")[0];
          // one example per dynamic route is enough: collapse ids
          const key = p.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ":id");
          if (![...seen].some((s) => s.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ":id") === key) && !queue.includes(p)) queue.push(p);
        }
      }
    }
    await ctx.close();
  }
}
await browser.close();
console.log(JSON.stringify(out, null, 1));
