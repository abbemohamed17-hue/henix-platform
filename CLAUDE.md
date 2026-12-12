# Henix Platform

Business system for Henix Group, an animal feed company with a mill in Ngong (Nairobi,
Kenya) and a sales branch in Mogadishu (Somalia). A third branch will be added. One
system, one database, every branch connected. Built by one developer (Abdullahi Mohamed).

## What we are building now

**Version 1 = the Mogadishu sales portal.** Mogadishu mills nothing. Finished feed is
loaded in Ngong, arrives by truck with an Excel loading sheet, is imported into stock,
sold and dispatched, and the money is tracked.

Version 1 covers phases 0 to 4 in `docs/01-scope-and-phases.md`:

0. Foundation and staff register: branches, roles, invite links, staff with staff numbers
1. Stock with Excel import: upload the loading sheet, preview, post; stock, low-stock
   warning, stock count
2. Selling and counter: customers, orders, counter sale (till), dispatch, invoice,
   delivery note
3. Order link: staff share a private link on WhatsApp; the customer orders and follows
   the order on that link
4. Money and accountant portal: payments, expenses, reports, owner's screen, accountant
   invite with ticked permissions

**Do not build yet:** the Ngong mill chain (suppliers, intake, raw store, recipes,
production, and the screen that produces the loading sheet) is phase 5. The HR module
(leave, attendance, shifts, pay records) is phase 6, a module in this same platform
that is priced separately: see `docs/07-hr-module.md`. Maintenance, supplier login, the
public website and automatic WhatsApp messages are phase 7. Do not connect scales or machines in any phase.

## Stack

- Next.js (App Router, TypeScript), one responsive web app, installable as a PWA
- Supabase: Postgres, Auth, Row Level Security, Storage
- Vercel for hosting and preview links
- PDF documents (invoice, delivery note, receipt note) generated on the server
- Excel: `.xlsx` read on the server for the loading sheet import; `.xlsx`/CSV export
  for the accountant
- WhatsApp through prefilled `wa.me` links only. No WhatsApp Business API.
- UI text in Somali and English from the start. Every string goes through translation keys.

## Rules that must never be broken

1. **One stock ledger.** Stock is never edited. Every change is a new row in `stock_moves`.
   Current stock is a view that sums it. `stock_moves` is append-only: no update, no delete.
2. **Every sale goes through the same ledger.** Order link, WhatsApp order and counter
   sale are all `orders` with a `channel`. There is no separate till database.
3. **Every row has a branch.** Every table except `branches` and `products` carries
   `branch_id`. Row Level Security enforces role, branch and the active flag on every
   read and write. The design must work for three or more branches.
4. **Every lot has a number.** Each received line becomes a `finished_lots` row. Dispatch
   lines point to lots. Oldest lot is proposed first.
5. **An import never posts by itself.** The Excel file becomes a draft receipt. A person
   checks the preview and presses Post. Unknown products or bad numbers block posting.
6. **Money is integers.** Minor units (cents) with a currency column. Mogadishu is USD,
   Ngong is KES. Never floats.
7. **Stock unit for finished feed is bags** (integer). A product row is one sellable
   item: feed type plus bag size.
8. **Audit by trigger.** Changes to prices, stock, orders, invoices, payments, staff and
   permissions are written to `audit_log` by database triggers.
9. **Document numbers** come from `doc_numbers`, per branch, type and year, for example
   `INV-MOG-2026-0001`.
10. **Public order links show one order only.** Long random token, expiry, rate limit.
    Never expose another customer's data, stock quantities or cost prices on a link.

## How to work in this repo

- Order inside every phase: migration and RLS policies, then the entry screen staff use
  most, then lists and the PDF, then the report.
- Write tests for three things: the stock ledger, the access policies, and the Excel
  import. A bug in any of them costs Henix money.
- Design for a phone first. Staff use personal phones; the office has one PC.
- Keep the schema ready for Ngong (see `docs/03-data-model.md`, "Later tables") but do
  not create those tables until phase 5.
- Open questions and their defaults are in `docs/05-open-decisions.md`. Build with the
  default. Do not block on an unanswered question.

## Read next

1. `docs/01-scope-and-phases.md`
2. `docs/02-roles-and-access.md`
3. `docs/03-data-model.md`
4. `docs/04-order-link-and-counter.md`
5. `docs/06-first-tasks.md`
6. `docs/07-hr-module.md` (later phase, read so version 1 does not block it)

## Decisions made while building version 1

- Login: phone + password stored as a hidden email `p<digits>@phone.henix.app` (no SMS provider). Accountant logs in with her real email.
- `post_dispatch(order, vehicle, driver, driver_phone, lines)` creates and posts the dispatch in one call; lines null = oldest lots.
- Line tables carry `branch_id` too. Extra objects: `rate_limit_hits`, `staff_names` view, `order_status_link()`.
- An order link stays readable for 30 days after the customer orders (status page).
- Invoice/receipt PDFs sent on WhatsApp use signed, expiring links (`PDF_LINK_SECRET`).
- Tests: `npm test` rebuilds a local Postgres DB (`scripts/local-db.sh`, auth stub in `supabase/local/`).
- The app runs in English only (user request 2026-12-06); Somali texts kept in dict.ts behind `SOMALI_ENABLED` in lib/i18n.
- Inbox (`/inbox`, migration 0059): `inbox_items` filled by triggers (public `link` orders, self sign-ups, page requests), the website contact form (`public_inbox_message`) and the email webhook `/api/inbox/email?branch=<code>` (secret `INBOX_WEBHOOK_SECRET`, header `x-inbox-key`). Owner sees email; sales clerk the rest. The top bar bell counts new inbox rows.
- Photo import (`/import`, `lib/import/photo-sheet.ts`): a photo/PDF of a loading sheet or delivery note is read by Claude (`claude-opus-5-5`, structured output) into the same `import_batches` rows as Excel, so the preview + Post flow (rule 5) is unchanged. Off unless `ANTHROPIC_API_KEY` is set.
