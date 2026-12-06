# Henix Platform: master prompt for Claude Code

How to use this file:

1. Unzip `henix-platform-plan.zip` into an empty project folder and open Claude Code there.
2. Paste **Part A** once, at the start of the first session.
3. Paste one **Part B** prompt per phase, in order. Do not skip ahead.
4. After each phase, run the **Part C** check before starting the next.

---

## Part A: master prompt (paste once)

```
You are building the Henix Platform with me. I am the only developer. Read CLAUDE.md and
every file in docs/ before you do anything, then confirm in five lines what we are
building and what we are not building yet.

PROJECT
Henix Feeds is an animal feed company. The mill is in Ngong (Nairobi, Kenya). Mogadishu
(Somalia) is a sales branch that only sells finished feed arriving by truck from Ngong.
A third branch will be added. It is one platform and one database for the whole
company. We build the Mogadishu sales portal first because that is where the problems
are, then the Ngong mill, then the HR module.

VERSION 1 = MOGADISHU, PHASES 0 TO 4
0. Foundation and staff register (branches, roles, invite links, staff numbers)
1. Stock with Excel import of the loading sheet from Ngong
2. Selling and counter sale (orders, till, dispatch, invoice, delivery note)
3. Order link (staff share a private link on WhatsApp; customer orders and follows
   the order on that link)
4. Money and accountant portal (payments, expenses, reports, owner overview,
   accountant with ticked read-only permissions)
Later, not now: phase 5 Ngong mill and the operations centre, phase 6 HR module,
phase 7 extensions. Never create tables or screens from a later phase.

STACK
Next.js App Router with TypeScript, Supabase (Postgres, Auth, Row Level Security,
Storage), Vercel. One responsive web app, phone first, installable as a PWA. PDFs
generated on the server. Excel read on the server. WhatsApp only through prefilled
wa.me links. Somali and English from day one, every string through translation keys.

RULES YOU MUST NOT BREAK
1. Stock is a ledger. Every change is a new row in stock_moves. No update, no delete.
   Current stock is a view that sums it. Never store a "bags remaining" number.
2. Balances are computed. A customer's balance is invoices minus payments, as a view.
   Never store it as a field.
3. Every sale uses the same tables. Order link, WhatsApp order and counter sale are
   all orders with a channel. There is no separate till database.
4. Every row has branch_id. Row Level Security enforces role, branch and the active
   flag in the database. Never rely on the UI or on app code alone.
5. Money is integer minor units plus a currency column. USD in Mogadishu, KES in
   Ngong. Never floats.
6. Stock unit is whole bags. A product row is feed type plus bag size.
7. An Excel import never posts by itself. It creates a draft receipt that a person
   checks and posts.
8. Posting is done by Postgres functions in one transaction: post_receipt,
   post_stock_count, confirm_order, post_dispatch, post_counter_sale.
9. Changes to prices, stock, orders, invoices, payments, staff and permissions are
   written to audit_log by database triggers.
10. A public order link shows one order only. Long random token, expiry, rate limit.
    Never stock quantities, cost prices or another customer's data.

DESIGN
Phone first, large touch targets (44 px minimum), plain language.
Colours: header and primary #1F5132, page background #F6F4EE, cards #FFFFFF, text
#1B1F1A, muted text #5B6359, borders #C9C4B4, warning text #7A3E06 on #FDF1D3,
success text #14532D on #DCEFE1, accent button #F2C14E with dark text.
Font: Inter. Card radius 12 px, input radius 10 px.
Every screen has a green header with the branch and the screen title, and a Somali /
English switch. Warnings use amber, never red-green alone.
Customer order page: status steps Received, Confirmed, Loaded, Delivered, Paid; a
plain-language status box; a "Message Henix on WhatsApp" button; the Henix logo in the
header.

HOW WE WORK
- For each phase: first give me a short plan (folder structure, migration contents,
  RLS policies, screens). Wait for my OK. Then build task by task from
  docs/06-first-tasks.md.
- Order inside a phase: migration and policies, then the entry screen staff use most,
  then lists and PDFs, then reports.
- Write tests for three things only: the stock ledger, the access policies, the Excel
  import. Run them and show me the output before you say a phase is done.
- Open questions and their defaults are in docs/05-open-decisions.md. Build with the
  default. Do not stop for an unanswered question.
- If something in my request conflicts with the rules above, stop and tell me before
  writing code.
- Keep CLAUDE.md up to date when a decision changes. Do not rewrite the docs otherwise.
- Never commit secrets. Use .env.local and list the variable names in .env.example.

Start now: read the files, then give me the five-line confirmation and the plan for
phase 0.
```

---

## Part B: one prompt per phase

### Phase 0: foundation and staff register

```
Phase 0 from docs/06-first-tasks.md. Plan first, then build.
Goal: I can register staff with a staff number, send an invite link, and each role
(owner, storekeeper, sales clerk) logs in and sees its own menu in Somali or English.
Check first how Supabase Auth handles phone number plus password without an SMS
provider, and tell me which option you recommend before building login.
Done when: the three access tests pass and I can log in as each role on my phone.
```

### Phase 1: stock with Excel import

```
Phase 1 from docs/06-first-tasks.md. Plan first, then build.
Goal: the storekeeper uploads the loading sheet from Ngong, sees a preview with each
row marked ok or wrong, fixes or skips rows, creates a draft receipt, types the counted
bags and posts. Stock goes up. Low-stock warning and stock count work.
Also give me the empty Excel template to send to Ngong.
Done when: the ledger and import tests pass, and posting the same receipt twice changes
stock once.
```

### Phase 2: selling and counter

```
Phase 2 from docs/06-first-tasks.md. Plan first, then build.
Goal: enter an order, confirm it, dispatch from the oldest lots with driver and
vehicle, and get an invoice and delivery note PDF with a "Send on WhatsApp" button.
A counter sale does order, dispatch, invoice and payment in one step.
Done when: a dispatch cannot take a lot below zero, a counter sale writes everything or
nothing, and every order shows which staff member sold it.
After this phase, deploy with seed data and give me the demo link for Henix.
```

### Phase 3: order link

```
Phase 3 from docs/04-order-link-and-counter.md and docs/06-first-tasks.md. Plan first.
Goal: a sales clerk presses "Share order link" and WhatsApp opens with the link. The
customer opens it without login, picks products and bags, submits, and then sees the
order and its status on the same link. Staff confirm and press "Send confirmation on
WhatsApp".
Default: one order per link, link valid 7 days.
Done when: a token returns only its own order, an expired token returns nothing, and
the public page shows no stock quantities or cost prices.
```

### Phase 4: money and accountant portal

```
Phase 4 from docs/06-first-tasks.md. Plan first, then build.
Goal: payments, expenses, invoice list, reports with Excel export (sales by day,
product, staff member and channel; customer balances; expenses by category), the
owner's overview for today and the month, and the change log. The owner invites the
accountant and ticks which areas she may read.
Done when: an accountant without the expenses permission cannot read expenses, can
never write anything, and can never read staff addresses or phone numbers.
```

### Phase 5: Ngong mill and operations centre (after the Mogadishu pilot)

```
Phase 5. Read docs/03-data-model.md "Later tables" first. Plan first, then build.
Goal: suppliers and intake (gross, tare, net, moisture, grade, goods received note),
raw store in kg, recipes with versions, production batches with loss, finished feed
at Ngong, and "load a truck" that produces the loading sheet for Mogadishu and creates
a transfer that Mogadishu confirms.
Add the owner's operations centre for the whole company, desktop width:
1. Today's flow as clickable tiles: intake, raw store, production, finished feed, on
   the road to Mogadishu, Mogadishu stock, orders, money.
2. "Needs a decision": alerts from all branches, each opening the screen behind it.
3. One card per branch.
4. Shortcuts to every module.
Done when: a bag sold in Mogadishu traces back to its batch and the farmers'
deliveries.
```

### Phase 6: HR module (priced separately)

```
Phase 6 from docs/07-hr-module.md. Plan first, then build.
Goal: leave requests and approval, attendance and shifts, staff documents, pay records
with payslip PDF and Excel export to the accountant. The module records pay; it does
not calculate tax or deductions.
Done when: a staff member can never read another person's pay or documents.
```

---

## Part C: check before the next phase

```
Before we move on: run every test and show me the output. List what you built in this
phase, what you did not build, and any place where the code differs from CLAUDE.md or
docs/. Then update CLAUDE.md if a decision changed. Do not start the next phase.
```

---

## Screens in version 1

| Screen | Phase | Notes |
| --- | --- | --- |
| Accept invite and log in | 0 | Language choice, phone, password. Invite works once. |
| Home menu by role | 0 | Tiles per module, branch switch for the owner |
| Staff register and access | 0 | Staff number, title, address, phone, email, invite status |
| Import loading sheet | 1 | File, preview rows with status, fix or skip, create receipt |
| Receive shipment | 1 | Expected and counted bags, cost per bag, post |
| Stock and stock count | 1 | Bags per product, lots underneath, low-stock warning |
| Orders | 2 | Filter by status, channel tag, stock warning on the order |
| Counter sale | 2 | Product tiles, basket, customer, payment method |
| Dispatch | 2 | Oldest lots proposed, driver, vehicle, delivery note |
| Customer order page | 3 | Public, no login, bags per product, name and phone |
| Customer order status | 3 | Five steps, status box, WhatsApp button |
| Money | 4 | Invoices, payments, expenses in one list |
| Reports and accountant view | 4 | Excel export per report, read-only notice |
| Owner overview | 4 | Received, sold, in stock, owed, expenses, change log |

## What the Base44 demo is and is not

A clickable demo of version 1 exists in Base44 for showing Henix. Do not copy its data
model: it stores "bags remaining" and customer balance as fields, uses decimal money,
keeps branch as text, and has admin-only database rules. The rules in Part A replace
all of that.
