// Runs every .from(t).select("...(...)") string found in the app against the LOCAL PostgREST with
// limit=0, to catch ambiguous or broken embeds (PGRST2xx) that only show up as an empty screen.
import fs from "node:fs"; import path from "node:path";
const URL_ = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321", KEY = process.env.SERVICE_KEY;
if (!/127\.0\.0\.1|localhost/.test(URL_)) throw new Error("local only");
const files = []; const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) { if (!/node_modules|\.next/.test(p)) walk(p); } else if (/\.tsx?$/.test(f)) files.push(p); } };
["app", "lib", "components"].forEach(walk);
const re = /\.from\("([a-z_]+)"\)\s*\.select\(\s*(["`])([^"`]*\([^"`]*)\2/g; let bad = 0, n = 0;
for (const f of files) { const src = fs.readFileSync(f, "utf8"); for (const m of src.matchAll(re)) {
  if (m[3].includes("${")) continue; n++;
  const r = await fetch(`${URL_}/rest/v1/${m[1]}?select=${encodeURIComponent(m[3].replace(/\s+/g, ""))}&limit=0`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } });
  if (!r.ok) { bad++; const j = await r.json().catch(() => ({})); console.log(`${f}: ${m[1]} -> ${r.status} ${j.code} ${(j.message ?? "").slice(0, 120)}`); } } }
console.log(`${n} embed selects checked, ${bad} broken`); process.exit(bad ? 1 : 0);
