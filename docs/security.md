# Security

How the Henix Platform protects its data, how to rotate each secret, and what to do when something
goes wrong. Written in the quality and security pass of 2026-12-08 (see `docs/quality-report.md` for
what was tested and what is still open). Nothing here makes the system unbreakable; it lists the
protections that exist and were tested.

## 1. What protects what

| Asset | Protection | Where | Tested by |
|---|---|---|---|
| Every table | Row Level Security on, policies check role, branch and the active flag | `supabase/migrations/*`, `auth_can`, `auth_in_branch` | `tests/db/access.test.ts`, `tests/db/access-matrix.test.ts` |
| Who may do what | Policy, grant and function snapshots; any change fails CI until the snapshot is updated and reviewed | `tests/db/access-snapshot/*.txt` | `tests/db/access-matrix.test.ts` |
| Anonymous visitors | No table, view or function privilege for `anon`; public pages call service-only functions from the server | migrations 0009, 0032, 0035 | access matrix test, `scripts/attack/rls-api.mjs` |
| Stock ledger | `stock_moves` is insert-only through posting functions; no update, delete or truncate; lot must match branch and product | 0002, 0035 | `tests/db/ledger.test.ts`, `tests/db/quality-pass.test.ts` |
| Money | Payments, invoices, adjustments append-only; invoices cannot be edited (trigger); totals checked against branch | 0003, 0011, 0035 | quality-pass tests |
| Audit | Triggers write `audit_log` for prices, stock, orders, invoices, payments, staff, permissions, lots, pages, numbers, imports; `audit_log` itself is append-only | 0004, 0035 | quality-pass tests |
| Double tap | Request keys: the same form submitted twice gives one sale, one payment, one order | 0036, `components/RequestKey.tsx` | quality-pass tests, e2e double-click |
| Public order link | 64-hex random token, expiry, one order per link, revoke is final, no stock numbers, no cost, no other customers; view 120 / 10 min, submit 5 per link and 10 per client / 10 min | 0006, 0035, `app/o/[token]` | `tests/db/order-link.test.ts`, `scripts/attack/public-links.mjs` |
| Customer and shop pages | Page tokens expire after 365 days; self sign-up pages see only their own orders; rate limits | 0031b, 0035 | `tests/db/customer-pages.test.ts` |
| Login | Phone or e-mail + password (Supabase Auth); 8 tries per account and 30 per client per 15 min | `app/login/actions.ts` | manual, e2e |
| Invites | Single use, expiry, refused for inactive staff; 10 tries per client per 15 min | 0001, 0035 | quality-pass tests |
| Uploads | Loading sheet: `.xlsx` only, 500 rows, 200 chars per cell, preview before posting. HR documents: pdf/jpg/png, 4 MB, path pinned to branch/staff | `lib/import`, `app/(app)/hr` | `tests/db/import.test.ts` |
| Links to PDFs | HMAC-signed with `PDF_LINK_SECRET`, expiring | `lib/sign.ts` | — |
| Browser | CSP, no framing, nosniff, HSTS, strict referrer, same-site redirects only | `next.config.ts`, `lib/flash.ts` | `curl -I` |
| Errors | Users see a generic message and a code; internal database messages are never shown; server errors are logged without personal data | `lib/public-errors.ts`, `instrumentation.ts`, `lib/scrub.ts` | `tests/unit/scrub.test.ts` |

## 2. Secrets: names, where they live, how to rotate

All secrets live in Vercel > Project `henix-platform` > Settings > Environment Variables, and in
Supabase > Project Settings. None is in the repository. After changing any of them, redeploy
production (Vercel > Deployments > Redeploy).

| Name | What it does | Rotate when | How |
|---|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only key that bypasses RLS (invites, public pages) | it may have been seen by anyone, or a developer leaves | Supabase > Project Settings > API Keys > create a new secret key, paste it into Vercel, redeploy, then delete the old key in Supabase |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public key, safe in the browser; RLS protects data | only with the service key or if Supabase asks | same place as above (publishable key) |
| `PDF_LINK_SECRET` | Signs invoice and receipt links sent on WhatsApp | a signed link leaked widely | Put a new long random string in Vercel, redeploy. All links already sent stop working; resend the ones customers need |
| `DEMO_PASSWORD` | Turns on the one-tap demo logins | before real data goes in (see "Needs Abbe" in the report) | Delete the variable in Vercel, redeploy, then switch the four demo users off (a real date in `banned_until`, never `'infinity'`) |
| Supabase database password | Direct database access | a developer leaves | Supabase > Project Settings > Database > Reset password |

## 3. If an account is compromised

1. **A staff phone is lost or a password leaked:** the owner opens Staff, sets the person inactive.
   RLS checks the active flag on every request, so access ends at once, even for an open session.
   Then reset the password (Supabase > Authentication > Users > the user > Send password recovery
   or set a new one) and reactivate when safe.
2. **The owner account:** reset the password in Supabase > Authentication, sign out all sessions for
   that user, check `audit_log` for changes to prices, staff, permissions and payments since the
   suspected time (the audit list is on the owner's screen; ask the developer for a query).
3. **The accountant:** untick the permissions on /users or set the profile inactive.
4. **The service key:** rotate it (section 2), then review `audit_log` rows with no user id.
5. Write down what happened, when it was noticed and what was changed.

## 4. Backups and restore

- The Supabase project is in a Pro organisation: daily backups are kept by Supabase
  (Supabase > Database > Backups). Point-in-time recovery is an extra paid add-on and is not on.
- `scripts/backup-restore-check.sh` proves a dump restores: it dumps `public`, `auth` and
  `storage`, restores into a fresh local database and compares stock moves, ledger sum, orders,
  invoices, payments, audit rows, users, policies and functions. Run 2026-12-08 against the local
  stack: all counts matched, 1 second, 868 KB (see the report).
- Restoring production is a decision for Abbe (it overwrites data). Supabase > Database > Backups
  > Restore restores the whole project to that day.
- Storage files (HR documents) are not inside the database dump; Supabase backups do not cover
  Storage objects either. Download them separately if they must be kept.

## 5. Checks that run on every push

`.github/workflows/ci.yml`: type check, lint, unit and database tests (ledger, access, import,
access matrix snapshots), production build. The end-to-end flow (`tests/e2e/main-flow.spec.ts`)
and the attack scripts in `scripts/attack/` run against a local Supabase stack only; they refuse
any URL that is not local.
