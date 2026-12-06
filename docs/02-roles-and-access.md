# Roles and access

Each login has one role and one branch. An owner has `branch_id = null`, which means all
branches. The database checks role, branch and the active flag on every read and write.

## Staff and logins are two things

- `staff` is the register: everyone who works at Henix, with a staff number, whether or
  not they use the system.
- `profiles` is a login. It points to a staff row (`staff_id`), except for the accountant,
  who is external.
- The owner registers a person first. Later, when that person needs access (for example
  to sell), the owner presses "Send invite link" on the staff row and picks a role.

## Roles in version 1

| Role (enum value) | Sees and does |
| --- | --- |
| `owner` | Everything in all branches. Changes products, prices, reorder levels. Registers staff, invites staff and the accountant, sets accountant permissions. Reads the change log. |
| `storekeeper` | Imports the loading sheet, receives shipments, stock, stock counts. Own branch. |
| `sales_clerk` | Customers, orders, order links, counter sales, dispatch, invoices, payments received, expenses. Own branch. Every order records the clerk's staff number. |
| `accountant` | Read-only. Sees only the areas ticked for her in `profile_permissions`. Exports. |

Later roles: `gate_clerk`, `production_operator` (phase 5), `hr` (phase 6), `supplier`,
`technician` (phase 7). Customers never log in; they use a private order link.

## Accountant permissions

Ticked by the owner at the invite, changeable later. Values of the `permission` enum:

| Permission | Gives read access to |
| --- | --- |
| `reports` | Sales, stock value and expense reports |
| `invoices` | Invoices and their PDFs |
| `payments` | Customer payments |
| `expenses` | Expenses |
| `customer_balances` | Customers and what they owe |
| `orders` | Orders and dispatches |
| `stock` | Stock, receipts and stock counts |

Default ticks: reports, invoices, payments, expenses, customer_balances. The accountant
never reads `staff` (addresses, phones) or `audit_log`.

## Access matrix, version 1

R = read, W = create and change, in the user's own branch unless owner. "P" = only with
the matching permission.

| Table group | owner | storekeeper | sales_clerk | accountant |
| --- | --- | --- | --- | --- |
| branches, products, product_prices, product_branch_settings | RW | R | R | R |
| staff | RW | own row R | own row R | none |
| profiles, invites, profile_permissions | RW | own R | own R | own R |
| import_batches, receipts, receipt_lines, finished_lots | RW | RW | R | P stock |
| stock_moves (insert only, through functions) | R | R | R | P stock |
| stock_counts | RW | RW | R | P stock |
| customers | RW | R | RW | P customer_balances |
| order_links, orders, order_lines, dispatches, dispatch_lines | RW | R | RW | P orders |
| invoices | RW | none | RW | P invoices |
| customer_payments | RW | none | RW | P payments |
| expenses | RW | none | RW | P expenses |
| audit_log | R | none | none | none |

## How it is built

- SQL helper functions used by every policy: `auth_role()`, `auth_branch()`,
  `auth_is_active()`, `auth_has_permission(p)`. Policies read from `profiles` and
  `profile_permissions`, never from client-supplied claims.
- `invites`: token, role, branch, optional `staff_id`, optional permission list, expiry.
  A token works once.
- Removing access sets `profiles.is_active = false`. Every policy checks it.
- Posting actions (post receipt, post dispatch, post counter sale, post stock count) are
  Postgres functions that write the documents and the stock moves in one transaction.
  Clients cannot insert into `stock_moves` directly.
- Public order links do not use RLS roles. They go through server routes that look up
  the token with the service key and return one order. See
  `docs/04-order-link-and-counter.md`.

## Login method

Default: phone number and a password set from the invite link. No SMS codes. Check how
Supabase Auth handles phone plus password without an SMS provider before building; the
fallback is a synthetic email derived from the phone number, hidden from the user. The
accountant logs in with her email.
