# Order link, counter sale and Excel import

Three ways stock leaves or enters, all on the one ledger.

## Order link (phase 3)

1. A sales clerk presses "Share order link" (from the order list, or on a customer).
   The server creates an `order_links` row with a long random token, the clerk's
   `staff_id`, the customer if known, and an expiry (default 7 days).
2. WhatsApp opens with a prefilled message containing
   `https://<app>/o/<token>`. The clerk sends it to the customer.
3. The customer opens the link, no login. The page shows the branch's products with
   price and a stock word (in stock, low, out), never exact quantities or cost.
4. The customer enters bags per product, name and phone, and submits.
5. The server creates the order: status `new`, channel `link`, `sold_by_staff_id` from
   the link, number `ORD-MOG-<year>-<n>`. The link now points to that order.
6. The same URL becomes the customer's order page: lines, total, status. It updates as
   staff move the order along.
7. Staff confirm the order (`confirm_order`). The order screen shows "Send confirmation
   on WhatsApp", which opens a prefilled chat to the customer with the order number,
   lines, total and the link.

Rules:

- A link can create one order. To order again, the customer needs a new link, or staff
  share a reusable customer link later (not in version 1).
- Stock is not reserved when the customer submits. It is reserved on confirm.
- Public routes run on the server with the service key and return only that order.
  Rate limit by token and IP. Expired or revoked tokens return a plain "link expired"
  page with the branch WhatsApp number.
- Automatic WhatsApp messages (without a clerk pressing a button) need the WhatsApp
  Business Platform: Meta business verification, approved templates, a fee per message.
  Phase 7.

## Counter sale (phase 2)

The till is a screen in this app, not a separate system.

1. The clerk picks products and bags. Price comes from `product_prices`.
2. The clerk picks the customer (or "walk-in") and the payment method. A known customer
   may buy on credit.
3. Post: `post_counter_sale` creates the order (channel `counter`), the dispatch from the
   oldest lots, the invoice, and the payment if paid now. Stock goes down in the same
   transaction.
4. A receipt PDF can be printed or sent on WhatsApp.

The till refuses a sale that would take a lot below zero.

## Excel import of the loading sheet (phase 1)

1. The storekeeper uploads the `.xlsx` Ngong sent with the truck.
2. The server reads the first sheet against the fixed template (columns in
   `docs/01-scope-and-phases.md`). The file is kept in Storage.
3. Preview: every row with a status: ok, unknown product, missing or non-numeric bags,
   duplicate row. Product is matched on `products.import_name` plus `bag_size_kg`.
4. The storekeeper fixes a row on screen (pick the right product) or skips it.
5. "Create receipt" makes a draft receipt with `bags_expected` from the sheet.
6. The storekeeper counts the truck, types `bags_received` where it differs, and posts.
   Only posting changes stock.

Guards: the same file (same hash) uploaded twice warns before creating a second
receipt. A receipt can always be typed by hand if there is no sheet.
