# Demo site

A separate copy of the app with an invented company, **Demo Feeds Ltd**, where a feed mill that is
thinking of buying the system can click around on its own. It has its own Supabase project and its
own Vercel project. It never touches Henix's real data: the scripts refuse the production project
(`iofurnozjcvrsemclidi`) by name and refuse any database that holds non-demo data.

What the demo holds after a seed (all invented, phone numbers in the fake `555` range, emails on
`example.com`):

- a mill branch **NRB** "Demo Feeds Mill (Nairobi)" in KES and a sales branch **CST**
  "Demo Feeds Sales (Coast)" in USD
- 6 products, 9 raw materials with nutrient values, 5 suppliers, approved recipes
- 60 days of history: trucks of raw material with lab results (one rejected), production batches and
  lots with lab tests (one held and released), a truck to the sales branch every Tuesday, orders,
  counter sales, dispatches, delivery trips, invoices, payments (some customers pay late), quotes,
  leads and follow-up calls, a complaint, expenses, supplier payments, planned expenses and sales
  targets. Every report, the morning report, the cash forecast, cost per bag and the production plan
  have something to show.
- three logins: `owner@demo.example.com`, `clerk@demo.example.com`, `store@demo.example.com`,
  all with the password in `DEMO_PASSWORD`. On the demo site the login page has one-tap buttons.

Every action goes through the app's own database functions as one of the demo users, so the stock
ledger, document numbers and audit rows work exactly as in real use. Only the dates are moved back
to the simulated day.

With `DEMO_MODE=1` the app shows the banner "Demo — invented data, resets every night" on every
page, puts the demo buttons first on `/login`, opens a notice instead of WhatsApp or email when a
`wa.me`/`mailto:` link or the share button is tapped, and never sends the morning email. Without
`DEMO_MODE` nothing changes.

## One-time setup (about 30 minutes)

### 1. Supabase project

1. supabase.com > New project. Name **henix-demo**, a strong database password (keep it in your
   password manager), region close to the users (the same as production is fine). Free plan is enough.
2. When it is ready, note from **Project Settings**:
   - the project ref (the 20 letters in the URL, e.g. `abcdefghijklmnopqrst`)
   - **API**: Project URL `https://<ref>.supabase.co`, the anon (publishable) key and the
     service_role (secret) key
   - **Database > Connection string > URI** (direct connection or session pooler, port 5432), with
     the password filled in. If the password has `@` or `/`, write them as `%40` and `%2F`.
3. **Authentication > Sign In / Providers > Email**: turn off "Allow new users to sign up" (visitors
   only use the demo logins). Turn off "Confirm email" is not needed: the script confirms the logins.

### 2. Apply all migrations

From the repository root, on a computer with `psql`:

```bash
export DEMO_DATABASE_URL='postgresql://postgres:<password>@db.<ref>.supabase.co:5432/postgres?sslmode=require'
for f in supabase/migrations/*.sql; do
  echo "$f"; psql "$DEMO_DATABASE_URL" -q -v ON_ERROR_STOP=1 -f "$f" || break
done
```

The loop stops at the first error. Every file must run, in order, on the empty project. (With the
Supabase CLI instead: `supabase link --project-ref <demo-ref>` then `supabase db push`. Check twice
that the link points at the **demo** ref, not production.)

### 3. Seed the demo company

```bash
export DEMO_DATABASE_URL='postgresql://postgres:<password>@db.<ref>.supabase.co:5432/postgres?sslmode=require'
export DEMO_SUPABASE_URL='https://<ref>.supabase.co'
export DEMO_SERVICE_ROLE_KEY='<service_role key of the demo project>'
export DEMO_PASSWORD='<a password for the three demo logins, 10+ characters>'
npm ci            # once
npm run demo:seed # node scripts/demo/seed-demo.mjs
```

It takes about 10 seconds and prints how many actions it made. A few "refused by the database" lines
are normal (for example a quote that became an order when that feed was out of stock: the app
refused it, as it would for a real clerk).

- The whole seed is one transaction: if it fails, nothing is written.
- Running it again does nothing ("already there"). To start over use `npm run demo:reset`.
- It refuses when any URL contains the production ref, when `DEMO_DATABASE_URL` is not the database
  of the project in `DEMO_SUPABASE_URL`, and when the database holds any branch that is not a demo
  branch or any login that is not `@demo.example.com`.
- If node reports a certificate error, download the CA certificate (Supabase > Project Settings >
  Database > SSL Configuration) and set
  `DEMO_DB_CA=/path/to/prod-ca-2021.crt`.

### 4. Vercel project

1. vercel.com > Add New > Project > import the same GitHub repository again. Name it e.g.
   **henix-demo**. Production branch: the same branch as the real app (`build/version-1`), so the
   demo always shows the current version.
2. Environment variables (Production and Preview), all from the **demo** Supabase project:

   | Name | Value |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://<demo-ref>.supabase.co` |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | demo anon key |
   | `SUPABASE_SERVICE_ROLE_KEY` | demo service_role key |
   | `NEXT_PUBLIC_APP_URL` | the demo address, e.g. `https://henix-demo.vercel.app` |
   | `PDF_LINK_SECRET` | a new long random string (not the production one) |
   | `DEMO_MODE` | `1` |
   | `DEMO_PASSWORD` | the same password as in step 3 |

   Do **not** set `RESEND_API_KEY`, `MORNING_REPORT_TO`, `CRON_SECRET`, `INBOX_WEBHOOK_SECRET`,
   Google login or `PUBLIC_SITE_HOSTS` on the demo project.
3. Deploy. Open the address: the dark orange banner is on top, `/login` starts with "Try the demo".

### 5. Nightly reset

Visitors can change anything, so the demo starts again every night. The workflow
`.github/workflows/demo-reset.yml` runs `scripts/demo/reset-demo.mjs` at 03:00 East Africa Time.
Add these **repository secrets** (GitHub > Settings > Secrets and variables > Actions):
`DEMO_DATABASE_URL`, `DEMO_SUPABASE_URL`, `DEMO_SERVICE_ROLE_KEY`, `DEMO_PASSWORD` (the values of
step 3). Without them the workflow only prints a notice. "Run workflow" on the Actions tab resets
at once.

The reset empties every table of the demo database and seeds again in one transaction (if the seed
fails, yesterday's demo stays), keeps the three logins and sets their password back to
`DEMO_PASSWORD`. It refuses any database with non-demo data, exactly like the seed.

## When a new migration is added

Apply the new file to the demo database too (same `psql` line as step 2 with that one file), then
run `npm run demo:reset`. If the seed fails after a migration changed a function it uses, fix
`scripts/demo/seed-lib.mjs`: `tests/db/demo-seed.test.ts` runs a 12-day seed on every `npm test`,
so a broken seed shows up there first.

## Turning the demo off

Pause or delete the Vercel project and the Supabase project, and delete the four `DEMO_*`
repository secrets. Nothing in production depends on them.
