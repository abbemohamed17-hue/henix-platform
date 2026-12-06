# Data model

Version 1 needs 25 tables. All ids are `uuid`. All tables have `created_at`. Money is
`bigint` minor units plus a `currency` text column (`USD`, `KES`). Stock is whole bags.

## Version 1 tables

### Core

**branches**: `id`, `code` (`MOG`, `NGO`, third to come), `name`, `kind` (`sales`,
`mill`), `currency`, `whatsapp_number`, `is_active`

**profiles**: `id` (= `auth.users.id`), `staff_id` (nullable, null for the accountant),
`full_name`, `phone`, `email`, `role` (enum), `branch_id` (null for owner), `locale`
(`so`, `en`), `is_active`

**invites**: `id`, `token` (unique), `role`, `branch_id`, `staff_id` (nullable),
`permissions` (array, for accountant invites), `created_by`, `expires_at`, `used_at`,
`used_by`

**audit_log**: `id`, `at`, `actor_id`, `branch_id`, `table_name`, `row_id`, `action`,
`old` (jsonb), `new` (jsonb). Written by triggers.

**doc_numbers**: `branch_id`, `doc_type`, `year`, `last_number`. Function
`next_doc_number(branch, type)`. Types: `EMP` staff number (per company, not per year),
`RCV` receipt, `ORD` order, `DN` delivery note, `INV` invoice, `PAY` payment.

### People

**staff**: `id`, `staff_no` (unique, for example `EMP-0012`), `full_name`, `title`,
`address`, `phone`, `email`, `branch_id`, `started_on`, `is_active`

**profile_permissions**: `profile_id`, `permission` (enum: `reports`, `invoices`,
`payments`, `expenses`, `customer_balances`, `orders`, `stock`). Primary key on both.

### Products

**products**: `id`, `name`, `name_so`, `bag_size_kg`, `import_name` (the name used in
the loading sheet), `is_active`. One row is one sellable item: feed type plus bag size.

**product_prices**: `id`, `product_id`, `branch_id`, `price_minor`, `currency`,
`valid_from`, `created_by`

**product_branch_settings**: `product_id`, `branch_id`, `reorder_level_bags`,
`is_sold_here`

### Receiving and lots

**import_batches**: `id`, `branch_id`, `file_name`, `storage_path`, `uploaded_by`,
`row_count`, `error_count`, `status` (`parsed`, `receipt_created`, `discarded`),
`receipt_id` (nullable), `rows` (jsonb: the parsed rows with per-row status)

**receipts**: `id`, `branch_id`, `number`, `received_on`, `from_branch_id` (nullable),
`from_location` (default `Ngong`), `truck_plate`, `driver_name`, `waybill_ref`, `note`,
`source` (`import`, `manual`), `status` (`draft`, `posted`), `created_by`, `posted_at`

**receipt_lines**: `id`, `receipt_id`, `product_id`, `bags_expected`, `bags_received`,
`cost_per_bag_minor`, `currency`, `batch_no` (nullable), `finished_lot_id`

**finished_lots**: `id`, `branch_id`, `product_id`, `lot_no`, `batch_no` (nullable),
`received_on`, `bags_initial`, `cost_per_bag_minor`, `currency`, `source_receipt_line_id`

### Stock

**stock_moves**: `id`, `branch_id`, `product_id`, `lot_id`, `qty_bags` (signed integer),
`reason` (`receipt`, `dispatch`, `count_adjust`, `damage`, `return`, `transfer_in`,
`transfer_out`), `ref_table`, `ref_id`, `at`, `created_by`. Append-only.

**stock_counts**: `id`, `branch_id`, `counted_on`, `product_id`, `lot_id` (nullable),
`system_bags`, `counted_bags`, `note`, `created_by`, `posted_at`

Views: `stock_by_lot`, `stock_by_product` (with `is_low`), `stock_available` (stock minus
bags on confirmed, not yet dispatched orders).

### Selling

**customers**: `id`, `branch_id`, `name`, `phone`, `location`, `credit_limit_minor`
(nullable), `note`, `is_active`

**order_links**: `id`, `branch_id`, `token` (unique, long random), `created_by_staff_id`,
`customer_id` (nullable), `order_id` (nullable, set when the customer submits),
`expires_at`, `revoked_at`

**orders**: `id`, `branch_id`, `number`, `customer_id`, `channel` (`link`, `whatsapp`,
`counter`), `status` (`new`, `confirmed`, `loaded`, `delivered`, `paid`, `cancelled`),
`sold_by_staff_id`, `ordered_at`, `confirmed_at`, `note`, `created_by` (nullable for
link orders)

**order_lines**: `id`, `order_id`, `product_id`, `bags`, `unit_price_minor`, `currency`

**dispatches**: `id`, `branch_id`, `number`, `order_id`, `dispatched_at`,
`vehicle_plate`, `driver_name`, `driver_phone`, `created_by`

**dispatch_lines**: `id`, `dispatch_id`, `order_line_id`, `lot_id`, `bags`

### Money

**invoices**: `id`, `branch_id`, `number`, `order_id`, `dispatch_id`, `customer_id`,
`issued_on`, `total_minor`, `currency`, `pdf_path`. One per dispatch, created by
`post_dispatch` or `post_counter_sale`. Never edited; a mistake is corrected with a
credit entry (later) or a note.

**customer_payments**: `id`, `branch_id`, `number`, `customer_id`, `invoice_id`
(nullable), `amount_minor`, `currency`, `method` (`cash`, `mobile_money`, `bank`),
`reference`, `paid_on`, `created_by`

**expenses**: `id`, `branch_id`, `spent_on`, `category`, `description`, `amount_minor`,
`currency`, `receipt_photo_path` (nullable), `created_by`

Views: `customer_balances` (invoices minus payments), `daily_overview`,
`sales_by_staff`, `sales_by_product`, `sales_by_channel`.

## Posting functions

| Function | Does, in one transaction |
| --- | --- |
| `create_receipt_from_import(batch_id)` | Creates a draft receipt from the valid rows. Does not touch stock. |
| `post_receipt(receipt_id)` | Creates lots, writes `receipt` moves, marks posted. Idempotent. |
| `post_stock_count(count_id)` | Writes one `count_adjust` move. |
| `confirm_order(order_id)` | Checks `stock_available`, sets `confirmed`. |
| `post_dispatch(dispatch_id)` | Checks lot stock, writes `dispatch` moves, creates the invoice, sets `loaded`. |
| `post_counter_sale(...)` | Creates order (channel `counter`), dispatch, invoice and payment together. |

## Later tables (do not create in version 1)

| Phase | Tables |
| --- | --- |
| 5. Ngong mill | `suppliers`, `supplier_prices`, `materials`, `material_branch_settings`, `deliveries`, `supplier_payments`, `recipes`, `recipe_lines`, `batches`, `batch_inputs` |
| 6. HR module | `leave_types`, `leave_requests`, `shifts`, `attendance`, `staff_documents`, `salaries`, `salary_payments` |
| 7. Extensions | `transfers`, `machines`, `fault_reports`, `work_orders`, `downtime` |

What later phases need from version 1, so do not design it away:

- `receipts.from_branch_id` links a Mogadishu receipt to the Ngong dispatch that
  produced the loading sheet.
- `stock_moves` gains an item type (raw or finished) and a kg quantity for raw materials.
- `finished_lots` gains a nullable `batch_id`.
- Trace a bag = dispatch line → finished lot → batch → batch inputs → deliveries → suppliers.
