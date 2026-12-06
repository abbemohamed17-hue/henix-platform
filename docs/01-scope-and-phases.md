# Scope and phases

Planning assumption: 15 hours a week, one developer. Version 1 (phases 0 to 4) is about
13 weeks and 195 hours. Henix gets a demo link after phase 2.

Module numbers refer to the function list sent to Henix (`docs/function-list.pdf`).

| Phase | Weeks | Hours | Modules | Henix can click at the end |
| --- | --- | --- | --- | --- |
| 0. Foundation and staff register | 1 to 2 | 30 | 13 (branches), 9 (staff register), invites, roles | Register staff with staff number, title, address, phone and email. Send an invite link. Each role sees its own menu. |
| 1. Stock with Excel import | 3 to 5 | 45 | 6, 13 (receiving) | Upload the loading sheet from Ngong, check the preview, post: stock goes up. Low-stock warning and stock count work. |
| 2. Selling and counter | 6 to 8 | 45 | 7, 8 | Enter an order or ring up a counter sale, dispatch, invoice and delivery note out on WhatsApp, stock goes down. |
| 3. Order link | 9 to 11 | 45 | 15, part of 14 | Staff share a link on WhatsApp. The customer picks products and quantities, sees the order and its status, gets the confirmation on WhatsApp. |
| 4. Money and accountant portal | 12 to 13 | 30 | 11, 12 | Payments, expenses, reports and the owner's screen. The owner invites the accountant and ticks what she may see. |
| Pilot | 14 to 15 | 30 | None | Mogadishu runs the system beside paper for two weeks. Fixes only. |
| 5. Ngong mill | After | about 120 | 1, 2, 3, 4, 5 | Ngong creates the loading sheet for each truck to Mogadishu. Intake, raw store, recipes, production. A bag sold in Mogadishu traces back to its batch and farmer. |
| 6. HR module (priced separately) | After version 1 | about 90 | 9 (leave, attendance, shifts, pay records) | Staff apply for leave and a manager approves. Attendance and shifts. Contracts on file. Pay recorded per person with payslip PDF. See `docs/07-hr-module.md`. |
| 7. Third branch and extensions | After | Open | 10, 14 (public website), supplier login, automatic WhatsApp messages | Priced one by one. |

## Version 1 screens

Phase 0
- Login (phone number and password), accept invite (set password)
- Staff register (owner): staff number, name, title, address, phone, email, branch,
  active. "Send invite link" on a staff row, with the role to give.
- Users: who has a login, deactivate
- Language switch: Somali, English

Phase 1
- Import loading sheet: upload `.xlsx`, preview with row-by-row status, fix or skip rows,
  create draft receipt
- Receive shipment: the draft receipt (from import or typed by hand): header and lines
  (product, bags expected, bags counted, cost per bag, batch number). Post.
- Download the empty loading sheet template
- Stock: per product, lots underneath, low-stock flag
- Stock count
- Products and prices (owner)

Phase 2
- Customers: list, detail with orders, invoices and balance
- Orders: list by status, order form (customer, lines, channel)
- Counter sale (till): pick products and bags, take payment, post in one step, receipt PDF
- Dispatch: pick lots (oldest proposed), driver and vehicle, post
- Invoice PDF and delivery note PDF, "Send on WhatsApp" button

Phase 3
- "Share order link" from the order list or a customer
- Public order page: products, prices, in stock / low / out, quantities, name and phone
- Public order status page on the same link: lines, total, status
- "Send confirmation on WhatsApp" button on the order

Phase 4
- Payments received, expenses
- Reports: sales by day, by product, by staff member, by channel; customer balances;
  stock value; expenses by category. Export to Excel.
- Invoices list
- Owner overview: received, sold, in stock, owed, expenses, today and month
- Invite accountant: tick the areas she may see. Accountant menu shows only those.
- Change log (owner), read from `audit_log`

## The loading sheet between Ngong and Mogadishu

1. Now: Ngong fills in the fixed Excel template by hand for each truck and sends it
   (WhatsApp or email). Mogadishu uploads it.
2. Phase 5: the Ngong portal produces the same sheet from its dispatch, as proof of what
   was loaded. The shipment also appears in Mogadishu as a transfer to confirm; the Excel
   file stays as the paper trail.

Template columns, one row per product: `date_loaded`, `truck_plate`, `driver`,
`waybill_ref`, `product`, `bag_size_kg`, `bags`, `batch_no`, `cost_per_bag`, `currency`.

## Demo

After phase 2, Henix gets a link seeded with their product names, bag sizes and sample
figures: import a loading sheet, enter an order, ring up a counter sale, dispatch, open
the invoice. On a phone, in Somali and English.
