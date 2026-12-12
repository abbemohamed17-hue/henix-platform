# Quality and security report

Pass run on 2026-12-08 on branch `claude/project-thread-xz23zv` (PR 7 into `build/version-1`),
following `docs/quality-pass.md`. Everything below was run against the **local** stack (Postgres
test database, a local Supabase stack, the app built with `next build` and served by `next start`).
Nothing was run against production, and nothing here is live yet. This report says what was tried
and seen; it does not claim the system cannot be broken.

**Deviation from the brief:** the app is English only (Abbe's decision, 2026-12-06), so the Somali
check was done as: every string goes through keys, no missing keys shown, Somali characters work in
inputs (names such as "Cabdiraxmaan Ciise", "Shidaal baabuurka — Xamar" are typed in the e2e test).

## Summary

| | Before | After |
|---|---|---|
| Tests | 73 database tests, no lint, no CI | 100 unit + database tests, 6 browser tests, oxlint clean, type check clean, CI on every pull request |
| API attack (13 actors × every table, view and function) | not run | 1 649 tries, 1 637 blocked; the 12 others are cross-branch price reads, allowed by the access matrix |
| Public order link attack | not run | 15 of 15 blocked |
| Counter screen, 2 years of data | 39.3 s | 0.09 s |
| Loading sheet post | impossible: the receipt page showed no lines | works, proven in the browser |

## Problems found and fixed

Severity: **Critical** = money, stock or another customer's data at risk or a core job impossible;
**High** = a real user can do something they must not, or a main screen unusable; **Medium** =
needs a determined user or a rare case; **Low** = polish.

| # | Severity | Problem | Fix | Test |
|---|---|---|---|---|
| 1 | Critical | Receipt page showed no lines (PostgREST refused an ambiguous embed), so no loading sheet could be posted from the screen | Name the relation (`551ca99`) | `tests/e2e/main-flow.spec.ts` step 1; `scripts/attack/embeds.mjs` checks all 56 embeds |
| 2 | Critical | With two years of data the counter took 39 s, the stock page 25 s, stock on the home screen 13 s, the order list 4.5 s: access checks ran once per row | Migration 0037 rewrites policies and views so checks run once per query | all access tests unchanged; numbers in "Performance" |
| 3 | High | A stock count could post against a lot of another product or branch (wrong stock, other branch's ledger) | 0035 lot guards on `stock_moves` and `stock_counts` | quality-pass.test.ts |
| 4 | High | Double tap made two sales, two payments, two orders, two expenses | 0036 request keys on every money/stock form, disabled button while saving | quality-pass.test.ts; e2e double-clicks |
| 5 | High | A revoked order link could be brought back to life by making a new link | 0035 `order_status_link` never clears a revoke | quality-pass.test.ts |
| 6 | High | Web shop: typing a known customer's phone showed that customer's stored name on the status page | 0035 `public_name`, CHECK note for staff | quality-pass.test.ts |
| 7 | High | `audit_log`, payments and other money tables could be truncated; audit rows could be changed by the service role | 0035 append-only and no-truncate triggers; truncate grants revoked | quality-pass.test.ts |
| 8 | High | `order_total` / `invoice_total` answered for invoices of other branches | 0035 branch check inside the functions | quality-pass.test.ts |
| 9 | High | A draft receipt or stock count could be marked posted by a direct write, skipping the ledger | 0035 guards refuse posting fields from client writes | quality-pass.test.ts |
| 10 | High | No limit on login or invite tries | 8 per account, 30 per client per 15 min; invites 10 per 15 min | manual; e2e reuses sessions because of it |
| 11 | Medium | Customer pages never expired | 365 days, renewed on request | quality-pass.test.ts |
| 12 | Medium | Payment accepted on a cancelled invoice and with a future date | 0035 `_record_payment` checks | quality-pass.test.ts |
| 13 | Medium | HR could set their own salary | 0035 policy | quality-pass.test.ts |
| 14 | Medium | Delivery runs open to every role; invites accepted for inactive staff | 0035 fleet roles; invite refused | quality-pass.test.ts |
| 15 | Medium | Public order input had no bounds (lines, bags, name, phone) | 0035 + server actions cap and validate | quality-pass.test.ts; public-links.mjs |
| 16 | Medium | Raw database errors (table and constraint names) shown to users and customers | `lib/public-errors.ts`, `dbError` hides internals | screen review |
| 17 | Medium | HR document path could be pointed at another file; upload type taken from the browser | path pinned, type and 4 MB checked on the server | screen review |
| 18 | Medium | PDF links fell back to the service key when `PDF_LINK_SECRET` was missing | secret required (set in Vercel production, checked) | screen review |
| 19 | Medium | Import accepted any file size and a KES cost in a USD branch | 500 rows, 200 chars a cell, currency check | import.test.ts |
| 20 | Medium | `back()` redirect accepted tab/newline tricks; export filename built from raw dates | stricter checks, `isoDateOr` | screen review |
| 21 | Medium | Waste page open without the stock tick; sample template not limited to the demo; HR pages visible with HR off | access checks | screen review |
| 22 | Medium | Dates were UTC: after 21:00 in Mogadishu "today" was tomorrow | `lib/format.ts` uses Africa/Nairobi (EAT, same as Mogadishu) | used across 25 files |
| 23 | Medium | A failing migration passed the test setup (`| grep || true`) | `scripts/local-db.sh` fails on error | CI |
| 24 | Low | Home screen 80 px wider than a phone | grid columns `minmax(0,1fr)` | crawl re-run |
| 25 | Low | No error, not-found or loading pages; money page blank for some roles; overview list bug | `app/error.tsx`, `not-found.tsx`, `loading.tsx`, redirects | crawl |
| 26 | Low | Installed app showed the browser error when offline | service worker with an honest offline page, no cached data | `tests/e2e/offline.spec.ts` |
| 27 | Low | npm audit: 2 high (unzipper, uuid via exceljs) | npm overrides | `npm audit`: 0 high, 5 moderate left |

## Attacks tried

### Database through the real API (`scripts/attack/rls-api.mjs`)
GoTrue logins for owner, storekeeper, two clerks, HR, gate clerk, production operator, mechanic,
a clerk of a third branch, an inactive user, two accountants with different ticks, plus anon.
For each: read every table and view, insert into another branch, update and delete, append-only
tables, escalation (change own role, branch, permissions, active flag, invite an owner), calling
service-only functions, GraphQL as anon, listing storage buckets.

| Kind | Tries | Blocked |
|---|---|---|
| read | 1 083 | 1 071 |
| insert / update / delete | 420 | 420 |
| call service-only functions | 84 | 84 |
| escalation (role, branch, ticks, re-activate, invite) | 55 | 55 |
| GraphQL, storage listing | 7 | 7 |

The 12 reads not blocked: gate, operator, mechanic and the third-branch clerk can read other
branches' `product_prices`, `product_branch_settings` and `current_prices`. That is in the access
matrix today; changing it is a visibility decision (see Needs Abbe). The script fails CI if
anything else ever gets through.

### Public order link over HTTP (`scripts/attack/public-links.mjs`)
| Attack | Result | Detail |
|---|---|---|
| guess 205 tokens (random, SQL, path, 5000 chars) | blocked | 0 opened an order form; responses: 200:expired-msg |
| expired link | blocked | form shown: false |
| revoked link | blocked | form shown: false |
| unknown vs expired vs revoked look the same (no oracle) | blocked | same message class |
| valid link page: no cost, stock, other customers, keys | blocked | none found |
| flood 130 views from one client | blocked | 11 of 130 answered 'too many' |
| submit bags=negative with 10k-char name and 500-char phone | blocked | refused: "Choose at least one bag." |
| submit bags=fraction with 10k-char name and 500-char phone | blocked | refused: "Choose at least one bag." |
| submit bags=huge with 10k-char name and 500-char phone | blocked | refused: "The order could not be sent. Please try again, or message He" |
| submit bags=exponent with 10k-char name and 500-char phone | blocked | refused: "Choose at least one bag." |
| submit bags=text with 10k-char name and 500-char phone | blocked | refused: "Choose at least one bag." |
| submit bags=zero with 10k-char name and 500-char phone | blocked | refused: "Choose at least one bag." |
| valid order with HTML in a 10k-char name: stored capped, never run | blocked | stored 120 chars, alert fired: false |
| 7 submits on one link from one client | blocked | answers 6 and 7: Too many requests. W / Too many requests. W |
| no order was created on expired, revoked or flooded links | blocked | 0 orders |

### Browser and server
- Every screen for 9 roles at 390 px and 1280 px, following every link (`scripts/e2e/crawl.mjs`):
  1 296 page views, all HTTP 200, no error page, no raw error text, no console errors except
  blocked outside images. Found the phone overflow (fixed) and that the A4 poster page is 794 px
  wide by design (it is a print page).
- Pages a role may not open redirect to home with "You do not have access" (seen for clerk on
  receipts, storekeeper on new order).
- Headers checked with `curl -I`: CSP, `X-Frame-Options: DENY`, nosniff, HSTS, referrer policy.
- No service key in `.next/static`; no secrets in git history; `.env*` ignored.
- Every embedded select in the app run against PostgREST (`scripts/attack/embeds.mjs`): 56, 0 broken.

## Main flow in a phone browser (`tests/e2e/main-flow.spec.ts`)
Storekeeper uploads a loading sheet (100 + 40 bags), checks nothing moved before Post, posts with
staff number; clerk double-taps a counter sale of 3 bags; clerk makes an order link; a customer
orders 5 bags on their own phone without login (rule 10 checked on the page); clerk confirms,
dispatches, records a part payment with a double tap; owner records an expense with a double tap.
After every step stock, payments, balances and the owner's numbers are compared with sums taken
straight from `stock_moves`, `customer_payments`, invoices and expenses. Last step: no lot below
zero, stock view equals the ledger, every balance equals invoices minus payments. 5 of 5 pass.

## Performance

Scratch database filled by `scripts/perf/big-ledger.sql`: two years of Mogadishu trading, 5 000
customers, 60 000 orders (about 80 a day), 180 000 order lines, 182 000 stock moves, 48 000
payments, 5 000 expenses. Queries timed as the owner with RLS on, median of 5
(`scripts/perf/measure.mjs`). Before = migrations up to 0036, after = 0037.

| Screen query | Before (ms) | After (ms) |
|---|---|---|
| home: stock by product | 12,875.1 | 52.2 |
| home: today (daily_overview) | 18.2 | 18 |
| home: open orders count | 4,171.9 | 5.4 |
| counter: stock available | 39,330.1 | 90.3 |
| stock: lots with bags | 25,278.9 | 281.9 |
| orders: latest 50 with customer | 4,488.1 | 22.4 |
| order page: lines | 0.4 | 0.5 |
| customers: balances top 50 | 3,582.4 | 127.3 |
| customer page: open invoices | 2.5 | 1.5 |
| customer page: payments | 1.4 | 0.4 |
| money: invoices latest 50 | 10.2 | 6.3 |
| reports: sales by day, 30 days | 253 | 229.9 |
| reports: sales by product, 30 days | 220 | 242.8 |
| reports: stock value | 258.3 | 250.5 |

Pages on a phone profile (`scripts/perf/pages.mjs`): 390 px, slow 4G (150 ms round trip,
1.6 Mbit/s), CPU slowed 4×, empty cache, after 0037 with the two years of data loaded in the local
stack. "Load" is the browser load event; "settled" is when the network goes quiet (the page streams
its data after the first paint).

| Page | Load (ms) | Settled (ms) | Transferred (KB) | JavaScript (KB, unzipped) |
|---|---|---|---|---|
| owner / | 1,646 | 3,776 | 290 | 482 |
| owner /stock | 1,700 | 3,215 | 297 | 482 |
| owner /orders | 1,550 | 3,433 | 276 | 482 |
| owner /customers | 1,512 | 3,667 | 296 | 482 |
| owner /money?tab=invoices | 1,511 | 3,987 | 308 | 482 |
| owner /reports | 1,589 | 3,493 | 269 | 482 |
| clerk /counter | 1,712 | 3,371 | 316 | 490 |
| clerk /orders/new | 1,788 | 3,556 | 339 | 482 |
| storekeeper /stock/count | 1,759 | 3,093 | 314 | 482 |

The page-level "before" with that data was not measured; the query table above shows where the
time went. JavaScript is 482 KB
unzipped on every page and is almost all React and the Next.js runtime; no heavy library reaches
the browser (exceljs and pdf-lib stay on the server). Indexes: the busy tables already had indexes
for the filters these screens use, so no new index was needed; the time was in the access checks. Lists are not paged yet: most lists are capped by query limits, see known weaknesses.

## Could not verify
- Anything on production: no attack, test or measurement touched it, by the brief. Problem 1
  (receipt lines) has existed since migration 0002, so it very likely affects production too, but
  this was not checked there.
- The CI end-to-end job (Supabase CLI inside GitHub Actions) was still running when this report was
  written; the type check, lint, database tests and build job passed on GitHub.
- Real phones and real Somali networks; the slow-4G numbers are an emulation.
- Supabase's own backups: `scripts/backup-restore-check.sh` proves a dump restores (local: all
  counts, ledger sum, payments, audit rows, users, policies and functions matched; 868 KB, 1 s),
  but restoring a Supabase daily backup was not tried (it would overwrite the project).
- Rate limits behind Vercel: they key on `x-forwarded-for`, which Vercel sets; locally it can be
  forged, so the local flood tests used one fixed address.
- Email and SMS flows: none exist.

## Known weaknesses (not fixed)
- Every signed-in role can read other branches' list prices and price settings (access matrix).
- The accountant can see staff names and staff numbers through `staff_names`.
- A sales clerk can sell at a price of 0, lower invoice totals by correction and change credit
  limits. These are business rules today, not bugs, but they are where money can leak.
- The web shop `?ref=` lets anyone credit a sale to any staff number (affects commission reports
  only if those are used).
- `public_register_customer` tells whether a phone number is already a customer (rate limited).
- Lists without paging (orders, customers, invoices); fine at today's volume, slow after a few
  years.
- About 10 places format money with `toFixed` instead of the shared formatter; a few hard-coded
  English strings outside the keys; some forms lose typed values after an error; cancelling an
  order has no confirm step; some links are shown to roles that cannot open them.
- 5 moderate npm audit findings (glob via archiver in exceljs's write path, not reachable from
  user input).
- The ESLint TypeScript parser cannot run on TypeScript 7; oxlint is used instead (no type-aware
  rules).
- The test data generator for performance does not respect lots (it is for timing only).

## Needs Abbe
1. **Remove the public demo owner login before real data goes in** (critical): delete
   `DEMO_PASSWORD` in Vercel and turn the four demo users off. Kept now by your decision.
2. **Turn on Leaked Password Protection**: Supabase > Authentication > Settings (the project is in
   a Pro organisation, so it is included).
3. **OK to apply migrations 0035, 0036 and 0037 to the production database and deploy this
   branch** (merge PR 7, then a production deploy). Nothing here is live.
4. Decide whether gate, production and mechanic staff should see other branches' prices, and
   whether the accountant should see staff numbers (visibility changes are yours to decide).
5. Decide whether a clerk may sell below a floor price or at 0, and who may change credit limits.
6. Optional, costs money: point-in-time recovery in Supabase if losing up to a day of data is
   not acceptable.
