# Henix Feeds: client context, pricing and consulting model

Status on 10 December 2026. Put this file in `docs/`. It is the one place that says
where the client relationship stands. Read it at the start of any session about Henix,
and save the section "What to remember" to your memory.

Everything is marked as one of three things: **Fact** (the client or Abbe said or showed
it), **Decision** (Abbe has chosen it), or **Proposal** (suggested, not yet said to the
client). Do not treat a proposal as agreed.

## What to remember

- The client has seen the whole system and wants the Mogadishu side now. Ngong is kept
  for later, not removed.
- No price has been said to the client yet. The first price they will hear is USD 600 for
  a 30-day paid trial in Mogadishu, then USD 300 a month.
- We do not sell software or hours. We sell a fixed 30-day engagement that ends with a
  written report showing where Mogadishu loses money. The system is the tool.
- The client already has a free invoicing app that it barely uses. Invoices and expense
  entry alone are not worth paying for. What matters is stock, the Ngong loading sheet,
  the order link, the counter, receipts reaching the accountant, and Somali.
- Code ownership is not settled. Until it is, nothing from the Henix build or data may be
  reused, shown or sold to another company.

## The client

- **Fact.** Henix Feeds makes animal feed. Mill in Ngong near Nairobi, a sales-only
  branch in Mogadishu, a third branch planned.
- **Fact.** The contact is a friend of Abbe's who is co-owner and process manager. He did
  not know Abbe as a developer before this and is cautious.
- **Fact.** His accountant or adviser has asked where the database is and where Henix's
  data ends up. Any answer about data location and ownership must be plain and exact.
- **Fact.** The biggest problem in Mogadishu, in the client's own words: receipts and
  expenses cannot be sorted and handed to the accountant as a finished list.

## What happened at the demo (9 December 2026)

- **Fact.** Abbe showed the full system, Mogadishu and Ngong.
- **Fact.** On the Mogadishu side they tested several forms together. The client disliked
  some of the design and asked for some changes. Abbe has the list; ask him for it before
  touching those screens.
- **Fact.** On Ngong the client first said they do not need it yet, then, after seeing it,
  said to keep it because they will need it later.
- **Fact.** The client said a Kenyan developer who uses AI offered to build such a system
  for 13,000 to 14,000 Kenyan shillings, about USD 100 to 110 at 129 KES per USD. Abbe
  considers that unrealistic for this platform. It is the only price the client has
  heard so far, so expect our USD 600 to be compared with it.
- **Fact (Abbe's reading).** Abbe feels the client undervalues the work because AI tools
  were used. This may simply be the client setting a low price expectation before any
  price was named.

## What the client uses today

- **Fact.** A mobile invoicing app with the organisation set up as Henix. On the
  screenshot it has one invoice, USD 72, dated 30 July 2026, still a draft, and an empty
  income and expense chart. It has invoices, customers, quotes, expenses and time logging.
- **Unverified.** It looks like Zoho Invoice, which is free with yearly limits on
  invoices, users and organisations. The app's name has not been confirmed with the client.
- **Fact.** It has no stock, no loading sheet from Ngong, no order link and no counter.
- **Open question for the client.** Why did they stop using it? The answer tells us what
  our system has to do better.

## Pricing: history and where it stands now

| Date | Model | Status |
| --- | --- | --- |
| 7 Dec | Fixed USD 14,000 in three parts (Mogadishu 6,500, Ngong 4,500, HR 3,000), 40% at start and 60% on approval, support USD 200 a month | Written, never sent. Superseded. |
| 9 Dec | Rent USD 300 a month for Mogadishu, or buy for USD 6,000 plus USD 150 a month | Proposal, not said to the client |
| 9 Dec | 30-day engagement for USD 600, paid on day 30 and only if delivered, then USD 300 a month | **Decision. This is what goes to the client.** |

Current offer, as written in the one-page document "Henix Mogadishu: 30 days to order"
(https://claude.ai/artifact/ULHr6CV5Cw6QxFaZPZEWea):

- Week 1: products, prices, staff and opening stock set up. Staff start photographing
  receipts.
- Weeks 2 to 4: Mogadishu runs stock, sales and expenses in the system. The accountant
  gets the expense file every week.
- Day 30: written report.
- Guarantee: if the accountant has not received a complete expense file, or the owner has
  not received the stock report, Henix pays nothing.
- After day 30: continue for USD 300 a month (hosting, support, backups and small changes
  included), or stop and keep the report and all data.
- Conditions: Henix names one person in Mogadishu responsible for receipts being
  photographed daily, and sends the product list and the Ngong loading sheet.

How the price may move from here:

- **Proposal.** If the client asks to buy: USD 6,000 for Mogadishu, then USD 150 a month.
  Half of rent already paid is credited. Raise this only after day 30.
- **Proposal.** Ngong is a later add-on with its own monthly price, not part of this offer.
- The USD figures are Abbe's own proposals, not market prices. Adjust them after asking
  the client what the receipt and stock problems cost per month.
- Do not go back to a free pilot. The client has already had the build for free.
- The old USD 14,000 offer document still exists
  (https://claude.ai/artifact/M5xueuA7NucktdDq7TDmYX). Do not send it or quote from it.

## Ownership and data

- **Fact.** Abbe earlier told the client the code and data are Henix's and that he will
  not sell the code to anyone else.
- **Proposal, not settled.** Under rent, the code stays Abbe's and the data is Henix's,
  exportable at any time. Under purchase, code, database and accounts are transferred to
  Henix whenever it asks, with no time limit and no extra cost.
- **Rule until settled.** Treat the Henix code and all Henix data as Henix's. Do not copy
  them into another project, and do not use Henix's name, data or screens in demos for
  others.
- **Fact.** The earlier offer said the database is at Supabase in a European region. Pick
  a European region when a project is created. Whether Kenyan data protection rules
  restrict storage abroad has not been checked.

## The consulting model

We are not offering hourly consulting or open-ended advice. The model is fixed packages
with a start, a method and a handover.

| Package | Length | What the client gets |
| --- | --- | --- |
| Stock and Loss Audit | 1 to 2 weeks, or the 30-day engagement above | Their stock, loading sheets and sales loaded into the system, and a report: missing bags per depot, stock difference per product, unpaid customer balances, expenses without receipts |
| Mill Operating Rollout | 3 to 6 weeks | Roles, the flow from intake to payment, staff training, a written handbook |
| Quarterly Margin Review | Each quarter | Three to five decisions on which products, depots and customers make money |

How problems are found when the client does not describe them:

1. Ask for papers, not opinions: a month of loading sheets, the sales book, the receipts,
   the customer debt list. Compare bags in against bags sold plus bags in stock.
2. Follow one bag from the truck arriving to the customer paying. Every step written by
   hand, or not written, is a leak.
3. Ask about events, not problems: when did a product last run out without warning, when
   was stock last counted and did it match, who owes the most and how is that known.
4. Let two weeks of live data show it.

Rules for anything written to the client:

- Never promise a saved amount. Promise deliverables only.
- A discrepancy is shown as a number. Never name or imply a person.
- Do not argue about AI or how the system was built. Talk about their stock, receipts and
  money.

## What this means for the build

The day-30 report must come out of the system, so these have priority over new features:

1. Receipt capture end to end: photo, reading, owner approval, weekly Excel file to the
   accountant with a link to each photo (`docs/08-receipt-capture.md`).
2. Stock difference per product: ledger balance against the last stock count.
3. Bags received against the Ngong loading sheet, per shipment, with the shortfall.
4. Customer balances, current.
5. One "Day 30 report" view or export that collects 1 to 4 for a chosen period.
6. The design changes the client asked for at the demo, once Abbe supplies the list.

Keep the Ngong and HR code in place but do not spend time on them until the client asks.
Do not put any price in the product.

## Other customers (not now)

- **Proposal.** Later target: small and medium grain and feed mills in Kenya, reached
  through the industry associations (AKEFEMA for feed, the Grain Mill Owners Association
  for small millers). Entry product is the Stock and Loss Audit.
- Blocked until ownership is settled with Henix and one client is paying.

## Open items for Abbe

- Say the price to the client by voice, then send the one-page offer.
- Fill in the start date on the offer.
- Get the name of the person responsible for receipts in Mogadishu.
- Give the agent the list of design changes from the demo.
- Ask what app they use today and why they stopped.
- Get the competing quote (KES 14,000) in writing, with what it includes: hosting,
  support, Somali, training, and who fixes faults.
- Settle rent or purchase, and with it who owns the code.
- A company to invoice from each month is needed; Abbe's sole proprietorship is being
  closed. This needs an accountant's advice.

## How to work with Abbe

Report in Swedish, short, with numbered next steps. Code and documents for the client in
English. Ask him only for approvals, accounts, secrets, payments and answers from Henix.
Tell him plainly when something is a poor idea.
