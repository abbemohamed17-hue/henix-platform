# Demo site (separate from production)

The demo runs on its own Supabase project (`henix-demo`) and its own Vercel project, so made-up
data never mixes with Henix's real data. Production stays empty and real.

Set up or reset the demo database (in this order):
1. Apply every file in `supabase/migrations/`.
2. `auth-users.sql` with `:DEMO_PASSWORD` replaced by the demo Vercel project's `DEMO_PASSWORD`.
3. `seed-demo.sql`: Nairobi mill (suppliers, intake, raw store, recipes, batches, machines, a truck
   on the way to Mogadishu, Kenya sales in KES) and Mogadishu sales (stock, orders, invoices, payments).

The demo Vercel project sets `DEMO_PASSWORD`, which shows the one-tap demo logins on /login.
Never set `DEMO_PASSWORD` on the production project and never run these scripts on production.
