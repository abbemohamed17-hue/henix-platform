# First tasks

Work through these in order. Each task ends with something that runs.

## Phase 0: foundation and staff register

- [ ] Create the Next.js app (App Router, TypeScript), Supabase project and Vercel project
- [ ] Translation keys with Somali and English, and a language switch
- [ ] Migration 0001: `branches`, `staff`, `profiles`, `invites`, `profile_permissions`,
      `audit_log`, `doc_numbers`, role and permission enums, helper functions
      `auth_role()`, `auth_branch()`, `auth_is_active()`, `auth_has_permission()`
- [ ] RLS policies for those tables, following `docs/02-roles-and-access.md`
- [ ] Seed: branch `MOG` (sales, USD), branch `NGO` (mill, KES, inactive), one owner,
      one storekeeper, one sales clerk, each with a staff row
- [ ] Staff register screen: add and edit staff, staff number from `doc_numbers`
- [ ] "Send invite link" on a staff row; accept-invite page; login; deactivate
- [ ] Menu that changes with the role
- [ ] Tests: a storekeeper in MOG cannot read an NGO row; a deactivated user reads
      nothing; a clerk cannot read another person's staff row

## Phase 1: stock with Excel import

- [ ] Migration 0002: `products`, `product_prices`, `product_branch_settings`,
      `import_batches`, `receipts`, `receipt_lines`, `finished_lots`, `stock_moves`,
      `stock_counts`, stock views
- [ ] The loading sheet template as a downloadable `.xlsx`
- [ ] Upload and parse on the server; preview with per-row status; fix or skip a row
- [ ] `create_receipt_from_import`, `post_receipt`, `post_stock_count`
- [ ] Block update and delete on `stock_moves` for every role
- [ ] Seed the Henix products with bag sizes, import names, USD prices, reorder levels
- [ ] Screens: products and prices (owner), import, receive shipment, stock, stock count
- [ ] Receipt note PDF
- [ ] Tests: posting a receipt twice changes stock once; stock equals the sum of moves;
      a sheet with an unknown product cannot be posted; the same file twice warns

## Phase 2: selling and counter

- [ ] Migration 0003: `customers`, `orders`, `order_lines`, `dispatches`,
      `dispatch_lines`, `invoices`, `customer_payments`
- [ ] `confirm_order`, `post_dispatch`, `post_counter_sale`
- [ ] Screens: customers, order list by status, order form, counter sale, dispatch
- [ ] Invoice, delivery note and till receipt PDF, each with "Send on WhatsApp"
- [ ] Tests: dispatch cannot exceed lot stock or ordered bags; a counter sale writes
      order, dispatch, invoice and payment or nothing at all

## Demo checkpoint

Deploy with seeded data. On a phone: import a loading sheet, post it, enter an order,
ring up a counter sale, dispatch, open the invoice. Send the link to Henix.

## Phase 3: order link

- [ ] Migration 0004: `order_links`
- [ ] "Share order link" with prefilled WhatsApp message
- [ ] Public order page and order status page at `/o/<token>`, Somali and English
- [ ] "Send confirmation on WhatsApp" on a confirmed order
- [ ] Rate limit and expiry
- [ ] Tests: a token returns only its own order; an expired token returns nothing; a
      link creates at most one order

## Phase 4: money and accountant portal

- [ ] Migration 0005: `expenses`, report views
- [ ] Screens: payments received, expenses, invoices list, reports with Excel export
- [ ] Owner overview and change log
- [ ] Invite accountant with ticked permissions; accountant menu built from them
- [ ] Tests: an accountant without `expenses` cannot read expenses; an accountant can
      never write; an accountant can never read `staff`
