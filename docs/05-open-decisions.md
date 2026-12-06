# Open decisions

Build with the default. Change it when Henix answers.

## Mogadishu, version 1

| Question | Why it changes the build | Default |
| --- | --- | --- |
| How does feed from Ngong arrive and get recorded today? Who counts the bags, is there a waybill, is a batch number printed on the bag, what does a bag cost landed in Mogadishu? | Shapes the receiving screen and the margin figure. | Bags expected and received per product, optional waybill and batch number, cost per bag typed by the owner. |
| Which columns does Ngong's loading sheet have today? | The import needs one fixed template that Ngong fills in the same way every time. | The template in `docs/01-scope-and-phases.md`. |
| Which is the third branch, and does it mill or only sell? | Decides whether it is set up like Mogadishu or like Ngong. | A sales branch set up like Mogadishu. |
| What may the accountant see? | Sets the default ticks on the accountant invite. | Reports, invoices, payments, expenses, customer balances. Never staff addresses or phones. |
| How long should an order link stay valid? | Security against how long customers take to order. | 7 days, one order per link. |
| How do Mogadishu customers pay: cash, mobile money or credit? | Decides what the payment screen records and how balances are checked. | All three methods, with a free-text reference. Credit allowed, optional limit per customer. |
| How good is the internet at the Mogadishu store? | Decides whether screens must work offline, which roughly doubles the work on entry screens. | Online only. Forms keep an unsent draft on the device. |
| Which devices do staff use? | A shared tablet needs fast user switching. Personal phones need small screens first. | Personal phones, one PC in the office. |
| How do staff log in? | Many staff have no email. SMS codes cost money per login. | Phone number plus a password set from the invite link. |
| Do counter sales go through this system or the separate POS? | Finished stock must have one source of truth. | All sales that leave the store are entered here as orders with channel `counter`. |
| What must a sales invoice contain in Mogadishu? | Decides whether the invoice PDF is a legal document. | The invoice in version 1 is an internal document. Ask Henix's accountant. |
| Who owns the hosting accounts and the data? | A client system should not depend on the developer's personal accounts. | Supabase and Vercel accounts in Henix's name on paid plans with backups, developer as admin. |

## When Ngong is added (phase 5)

| Question | Default |
| --- | --- |
| How are deliveries weighed: weighbridge ticket, platform scale per bag, or bag count? | Gross, tare, net, plus an optional bag count. |
| Is raw stock counted in kg or in bags? | Kg everywhere. Bags shown as a calculated figure. |
| What happens to a rejected or partly accepted delivery, and does moisture reduce the price? | Accept or reject whole delivery. Price edited by the manager. |
| Do operators substitute materials during a batch? | Actual inputs are always recorded per lot. The recipe is the plan. |
| Same products and recipes as Mogadishu sells, which currency, which language? | Same products, KES prices, English screens. |
| Tax invoices in Kenya | The Kenya Revenue Authority requires businesses to issue electronic tax invoices through eTIMS (https://www.kra.go.ke/business/etims-electronic-tax-invoice-management-system/learn-about-etims/what-is-etims). Scope an eTIMS connection with the accountant before Ngong goes live. |

## Public website (phase 7)

| Question | Default |
| --- | --- |
| What is henixgroup.co.ke built on, and who controls the domain? | Product and order pages are built in this app on a subdomain. |
