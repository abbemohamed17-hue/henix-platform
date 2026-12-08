import { chromium } from "playwright"; import fs from "node:fs";
const { users } = JSON.parse(fs.readFileSync("/tmp/users.json","utf8"));
const [who, ...paths] = process.argv.slice(2);
const b = await chromium.launch(); const ctx = await b.newContext({ viewport:{width:390,height:844} });
await ctx.route(u=>!/localhost|127\.0\.0\.1/.test(u.toString()), r=>r.abort()); const p = await ctx.newPage();
const sf=`/tmp/e2e-state-${who}.json`; if (fs.existsSync(sf)) await ctx.addCookies(JSON.parse(fs.readFileSync(sf)).cookies);
await p.goto("http://localhost:3000/"); if (p.url().includes("/login")) { await p.fill('input[name="id"]', users[who].email); await p.fill('input[name="password"]', users[who].password);
await Promise.all([p.waitForURL(u=>!u.pathname.startsWith("/login")), p.click('button[type="submit"]')]); await ctx.storageState({path:sf}); }
for (const path of paths) { await p.goto("http://localhost:3000"+path); await p.waitForLoadState("networkidle").catch(()=>{});
 const r = await p.evaluate(()=>{const W=innerWidth;const out=[];for(const e of document.querySelectorAll("body *")){const b=e.getBoundingClientRect();if(b.right>W+2&&b.width>0){const s=getComputedStyle(e.parentElement);if(e.parentElement&&e.parentElement.getBoundingClientRect().right<=W+2)out.push(e.tagName+"."+[...e.classList].join(".")+" w="+Math.round(b.width)+" right="+Math.round(b.right)+" txt="+(e.innerText||"").slice(0,40).replace(/\n/g," "))}}return out.slice(0,6)});
 console.log(path, r); }
await b.close();
