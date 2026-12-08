// Times the queries behind the busiest screens, as the owner (RLS on), on a scratch database
// filled by big-ledger.sql. Prints the median of 5 runs per query in milliseconds.
// Usage: node scripts/perf/measure.mjs postgres://postgres@localhost:54322/henix_perf [label]
import pg from "pg";
const url = process.argv[2]; if (!/localhost|127\.0\.0\.1/.test(url)) throw new Error("scratch database only");
const c = new pg.Client({ connectionString: url }); await c.connect();
const [{ id: B }] = (await c.query("select id from branches where code='MOG'")).rows;
const [{ id: CU }] = (await c.query("select customer_id id from invoices where number like 'INV-PERF-%' limit 1")).rows;
const [{ id: OR }] = (await c.query("select id from orders where number = 'ORD-PERF-30000'")).rows;
const Q = {
  "home: stock by product": [`select name, bags, is_low from stock_by_product where branch_id = $1`, [B]],
  "home: today (daily_overview)": [`select * from daily_overview where branch_id = $1 and day = date '2026-12-08'`, [B]],
  "home: open orders count": [`select count(*) from orders where branch_id = $1 and status in ('new','confirmed')`, [B]],
  "counter: stock available": [`select product_id, available_bags from stock_available where branch_id = $1`, [B]],
  "stock: lots with bags": [`select * from stock_by_lot where branch_id = $1 and bags > 0 order by received_on`, [B]],
  "orders: latest 50 with customer": [`select o.id, o.number, o.status, c.name from orders o join customers c on c.id = o.customer_id where o.branch_id = $1 order by o.ordered_at desc limit 50`, [B]],
  "order page: lines": [`select * from order_lines where order_id = $1`, [OR]],
  "customers: balances top 50": [`select * from customer_balances where branch_id = $1 order by balance_minor desc limit 50`, [B]],
  "customer page: open invoices": [`select invoice_id, number, open_minor from invoice_status where customer_id = $1 and open_minor > 0`, [CU]],
  "customer page: payments": [`select * from customer_payments where customer_id = $1 order by paid_on desc`, [CU]],
  "money: invoices latest 50": [`select invoice_id, number, issued_on, total_minor, open_minor from invoice_status where branch_id = $1 order by issued_on desc limit 50`, [B]],
  "reports: sales by day, 30 days": [`select * from sales_by_day where branch_id = $1 and day between date '2026-11-08' and date '2026-12-08'`, [B]],
  "reports: sales by product, 30 days": [`select * from sales_by_product where branch_id = $1 and day between date '2026-11-08' and date '2026-12-08'`, [B]],
  "reports: stock value": [`select * from stock_value where branch_id = $1`, [B]],
};
const out = {};
for (const [name, [sql, p]] of Object.entries(Q)) {
  const t = [];
  for (let i = 0; i < 5; i++) {
    await c.query("begin");
    await c.query("select set_config('request.jwt.claims', $1, true), set_config('role', 'authenticated', true)", [JSON.stringify({ sub: "00000000-0000-0000-0000-0000000000a1", role: "authenticated" })]);
    const s = process.hrtime.bigint(); await c.query(sql, p); t.push(Number(process.hrtime.bigint() - s) / 1e6);
    await c.query("rollback");
  }
  out[name] = Math.round(t.sort((a, b) => a - b)[2] * 10) / 10;
}
console.log(JSON.stringify({ label: process.argv[3] ?? "", ms: out }, null, 1));
await c.end();
