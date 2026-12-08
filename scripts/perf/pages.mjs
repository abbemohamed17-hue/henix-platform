// Loads the busiest screens on a phone profile (390 px, slow 4G: 150 ms RTT, 1.6 Mbit/s down,
// 4x slower CPU) and records load time and bytes. LOCAL ONLY. Usage: node scripts/perf/pages.mjs /tmp/users.json [label]
import fs from "node:fs"; import { chromium } from "playwright";
const BASE = process.env.APP_URL ?? "http://localhost:3000"; if (!/localhost|127\.0\.0\.1/.test(BASE)) throw new Error("local only");
const { users } = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const PAGES = { owner: ["/", "/stock", "/orders", "/customers", "/money?tab=invoices", "/reports"], clerk: ["/counter", "/orders/new"], storekeeper: ["/stock/count"] };
const b = await chromium.launch(); const out = {};
for (const [who, paths] of Object.entries(PAGES)) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.route((u) => !/localhost|127\.0\.0\.1/.test(u.toString()), (r) => r.abort());
  const p = await ctx.newPage();
  const sf = `/tmp/e2e-state-${who === "clerk" ? "clerk" : who}.json`;
  if (fs.existsSync(sf)) await ctx.addCookies(JSON.parse(fs.readFileSync(sf, "utf8")).cookies);
  await p.goto(BASE + "/"); if (p.url().includes("/login")) {
    await p.fill('input[name="id"]', users[who].email); await p.fill('input[name="password"]', users[who].password);
    await Promise.all([p.waitForURL((u) => !u.pathname.startsWith("/login")), p.click('button[type="submit"]')]); await ctx.storageState({ path: sf });
  }
  const cdp = await ctx.newCDPSession(p);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  for (const path of paths) {
    let bytes = 0, js = 0;
    cdp.on("Network.loadingFinished", (e) => { bytes += e.encodedDataLength; });
    const onResp = (r) => { if (r.url().endsWith(".js")) r.body().then((x) => { js += x.length; }).catch(() => {}); };
    p.on("response", onResp);
    // a cold visit: no cache
    await cdp.send("Network.clearBrowserCache");
    const t0 = Date.now(); const r = await p.goto(BASE + path, { waitUntil: "load", timeout: 120000 }); const load = Date.now() - t0;
    const ttfb = await p.evaluate(() => Math.round(performance.getEntriesByType("navigation")[0].responseStart));
    await p.waitForLoadState("networkidle").catch(() => {}); const idle = Date.now() - t0;
    p.off("response", onResp); cdp.removeAllListeners("Network.loadingFinished");
    out[`${who} ${path}`] = { status: r.status(), ttfb_ms: ttfb, load_ms: load, idle_ms: idle, transferred_kb: Math.round(bytes / 1024), js_kb_uncompressed: Math.round(js / 1024) };
    console.error(who, path, JSON.stringify(out[`${who} ${path}`]));
  }
  await ctx.close();
}
await b.close();
console.log(JSON.stringify({ label: process.argv[3] ?? "", profile: "390px, slow 4G 150ms/1.6Mbps, CPU x4, cold cache", pages: out }, null, 1));
