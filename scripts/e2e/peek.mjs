import { chromium } from "playwright"; import fs from "node:fs";
const { users } = JSON.parse(fs.readFileSync("/tmp/users.json","utf8"));
const [who, path] = process.argv.slice(2);
const b = await chromium.launch(); const p = await b.newPage({ viewport:{width:390,height:844} });
await p.goto("http://localhost:3000/login"); await p.fill('input[name="id"]', users[who].email); await p.fill('input[name="password"]', users[who].password);
await Promise.all([p.waitForURL(u=>!u.pathname.startsWith("/login")), p.click('button[type="submit"]')]);
const r = await p.goto("http://localhost:3000"+path); console.log(r.status(), p.url()); await p.waitForLoadState("networkidle").catch(()=>{}); await p.waitForTimeout(3000);
console.log((await p.locator("main, body").first().innerText()).slice(0,1500));
await p.screenshot({path:"/tmp/peek.png", fullPage:true}); await b.close();
