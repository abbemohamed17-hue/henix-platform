# Henix Feeds: client context, pricing and consulting model

Status on 10 December 2026. Put this file in `docs/`. It is the one place that says
where the client relationship stands. Read it at the start of any session about Henix,
and save the section "What to remember" to your memory.

Everything is marked as one of three things: **Fact** (the client or Abbe said or showed
it), **Decision** (Abbe has chosen it), or **Proposal** (suggested, not yet said to the
client). Do not treat a proposal as agreed.

## What to remember
- The client has seen the whole system. Abbe finishes the system first, then sends the
  offer.
- The offer is: the whole system, Mogadishu and Ngong, free for one month, then the client
  rents it, buys it, or stops.
- Prices after the free month: Mogadishu USD 100 a month or USD 2,000 once; Ngong USD 100
  a month or USD 3,000 once; both USD 180 a month or USD 4,500 once.
- Rent means Abbe owns the system and the client uses it. Buy means the client owns the
  code, database and accounts, and pays the running costs itself.
- Mogadishu is cut down to what is needed: stock, orders, counter sales, invoices, the
  order and invoice sent to the customer as a WhatsApp link, customer balances, and
  receipts to the accountant. The public web page where a customer places an order
  himself is removed from the offer.
- No price has been said to the client yet.
- Until the client has chosen rent or buy, nothing from the Henix build or data may be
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
  heard so far, so expect our prices to be compared with it.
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
| 7 Dec | Fixed USD 14,000 in three parts, support USD 200 a month | Written, never sent. Superseded. |
| 9 Dec | 30-day engagement for USD 600 paid only if delivered, then USD 300 a month, or buy for USD 6,000 | Superseded. These figures were not checked against the market and were too high. |
| 10 Dec | One free month of the whole system, then rent or buy at the prices below | **Decision. This is what goes to the client.** |

Current offer, as written in "Henix Feeds: system offer"
(https://claude.ai/artifact/BK7bLxLX8iZLFf9Z5uGNHa):

| | Rent, per month | Buy, once |
| --- | --- | --- |
| Mogadishu sales | USD 100 | USD 2,000 |
| Ngong mill | USD 100 | USD 3,000 |
| Both together | USD 180 | USD 4,500 |

- Free month: full system, both branches, set up with Henix's products, prices, staff and
  opening stock, training by video call. Abbe pays the running costs for that month.
  Access ends on the end date unless Henix has chosen to rent or buy. The start and end
  dates are not filled in yet.
- Rent: hosting, backups, support and small changes included. One month's notice.
- Buy: half when Henix decides, half at handover. Henix then pays the providers itself,
  and pays the first month and the first year of the web address, about USD 70, before
  handover. Support is optional at USD 75 a month.
- Half of rent already paid is taken off the price if Henix buys later.
- If Henix stops, it keeps all its data and owes nothing.

Running costs today, about USD 50 a month: Supabase Pro USD 25, Vercel Pro USD 20, a
`.co.ke` web address about USD 15 to 22 a year, and AI reading of receipts at a few
dollars a month (an estimate, not measured). At USD 100 rent for one part, about USD 50
is left after running costs.

Market prices used in the offer, checked 10 December 2026 from the vendors' own pages:

- Custom-built system in Kenya: from KES 300,000 at one agency; KES 400,000 to 700,000
  for a custom route system at another.
- Zoho Inventory: USD 39 to 299 a month; the lowest plan covers 2 users, 1 warehouse and
  500 orders.
- A Kenyan subscription business system: KES 3,500 to 5,500 a month plus KES 10,000 setup.
- Odoo: from USD 9.10 per user a month, setup by a partner extra.

These are a handful of published prices, not a market study. USD 2,000 is about
KES 258,000, below the lowest custom-build price found. The rent is above the cheapest
ready-made apps.

Older offer documents still exist and must not be sent or quoted:
https://claude.ai/artifact/M5xueuA7NucktdDq7TDmYX (USD 14,000) and
https://claude.ai/artifact/ULHr6CV5Cw6QxFaZPZEWea (USD 600 for 30 days).

## Ownership and data

- **Fact.** Abbe earlier told the client the code and data are Henix's and that he will
  not sell the code to anyone else.
- **Decision.** Under rent, the system is Abbe's and the data is Henix's, exportable at
  any time. Under purchase, the code, database and accounts are handed over to Henix.
  Which one applies is the client's choice at the end of the free month.
- **Rule until the client has chosen.** Treat the Henix code and all Henix data as Henix's. Do not copy
  them into another project, and do not use Henix's name, data or screens in demos for
  others.
- **Fact.** The earlier offer said the database is at Supabase in a European region. Pick
  a European region when a project is created. Whether Kenyan data protection rules
  restrict storage abroad has not been checked.

## The consulting model

Consulting is not priced in the current offer. It is the method Abbe uses during the
free month to show the client what the system finds, and a model for later customers.

We are not offering hourly consulting or open-ended advice. The model is fixed packages
with a start, a method and a handover.

| Package | Length | What the client gets |
| --- | --- | --- |
| Stock and Loss Audit | 1 to 2 weeks, or during the free month | Their stock, loading sheets and sales loaded into the system, and a report: missing bags per depot, stock difference per product, unpaid customer balances, expenses without receipts |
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
Abbe is finishing the system before the offer is sent. Priority order:

1. The design changes the client asked for at the demo, once Abbe supplies the list.
2. Mogadishu, complete and tested end to end: stock from the Ngong loading sheet, orders,
   counter sales, invoices, customer balances.
3. Sharing by WhatsApp: the order confirmation and the invoice go to the customer as a
   link opened from a prefilled WhatsApp message. The customer can view them, not place
   an order. Hide or remove the public page where a customer builds an order himself;
   keep the code if removing it is risky, but it must not be reachable.
4. Receipt capture to the accountant (`docs/08-receipt-capture.md`). It stays in
   Mogadishu unless Abbe says otherwise.
5. Ngong working well enough for the client to test it during the free month.
6. A way to switch a branch's access off on the end date, without deleting any data, and
   a full data export for the client.

Do not put any price in the product. Do not build HR now.

## Other customers (not now)

- **Proposal.** Later target: small and medium grain and feed mills in Kenya, reached
  through the industry associations (AKEFEMA for feed, the Grain Mill Owners Association
  for small millers). Entry product is the Stock and Loss Audit.
- Blocked until ownership is settled with Henix and one client is paying.

## Open items for Abbe
- Finish the system, then say the prices to the client by voice and send the offer.
- Fill in the start date and the end date of the free month.
- Give the agent the list of design changes from the demo.
- Confirm whether receipts to the accountant stay in the Mogadishu part.
- Get the name of one responsible person in each branch.
- Ask what app they use today and why they stopped.
- Get the competing quote (KES 14,000) in writing, with what it includes: hosting,
  support, Somali, training, and who fixes faults.
- A company to invoice from is needed; Abbe's sole proprietorship is being closed. This
  needs an accountant's advice.

## How to work with Abbe

Report in Swedish, short, with numbered next steps. Code and documents for the client in
English. Ask him only for approvals, accounts, secrets, payments and answers from Henix.
Tell him plainly when something is a poor idea.
