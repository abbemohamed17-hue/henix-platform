// Fills an EMPTY demo database (all migrations applied, nothing else) with the invented company
// "Demo Feeds Ltd": a mill, a sales branch and 60 days of history. Never production.
//
//   DEMO_DATABASE_URL=postgresql://postgres:...@db.<demo-ref>.supabase.co:5432/postgres \
//   DEMO_SUPABASE_URL=https://<demo-ref>.supabase.co DEMO_SERVICE_ROLE_KEY=... DEMO_PASSWORD=... \
//   node scripts/demo/seed-demo.mjs
//
// Refuses when the URL is the production project, when the database holds anything that is not
// demo data, and does nothing when the demo is already there. See docs/demo-site.md.
import { run } from "./common.mjs";

await run({ wipe: false }).catch((e) => {
  console.error(`demo: seed failed, nothing was written: ${e.message}`);
  process.exit(1);
});
