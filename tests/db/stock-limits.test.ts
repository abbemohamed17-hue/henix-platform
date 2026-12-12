// A line may hold at most 100 000 bags; stock totals cannot overflow; "+ Add stock" is atomic and once per key.
import { describe, expect, it } from "vitest";
import { toBags } from "../../lib/money";
import { all, as, asAdmin, errorOf, inTx, one } from "./helpers";
import { makeWorld } from "./world";

describe("bag limit", () => {
  it("toBags refuses more than 100000 and anything that is not a whole number", () => {
    expect(toBags("100000")).toBe(100000);
    expect(toBags("100001")).toBeNull();
    expect(toBags("2000000000")).toBeNull();
    expect(toBags("12.5")).toBeNull();
  });

  it("the database refuses receipt lines, lots and counts above the limit", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.store.id);
      const r = (await one<{ id: string }>(c, "insert into receipts (branch_id) values ($1) returning id", [w.mog])).id;
      const ins = (n: number) => `insert into receipt_lines (receipt_id, branch_id, product_id, bags_expected, bags_received, currency) values ('${r}','${w.mog}','${w.dairy}',${n},${n},'USD')`;
      await c.query("savepoint a");
      expect(await errorOf(c, ins(2000000000))).toMatch(/bags_expected_max|bags_received_max|violates check/);
      await c.query("rollback to savepoint a");
      await c.query(ins(100000));
      await asAdmin(c);
      await c.query("savepoint b");
      expect(await errorOf(c, "insert into finished_lots (branch_id, product_id, lot_no, received_on, bags_initial, cost_per_bag_minor, currency) values ($1,$2,'X1',current_date,100001,0,'USD')", [w.mog, w.dairy])).toMatch(/bags_initial_max/);
      await c.query("rollback to savepoint b");
      await as(c, w.store.id);
      expect(await errorOf(c, "insert into stock_counts (branch_id, product_id, counted_bags) values ($1,$2,2000000000)", [w.mog, w.dairy])).toMatch(/counted_bags_max/);
    }));

  it("a branch total above the integer limit does not break stock_by_product for anybody", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await asAdmin(c);
      const lot = (await one<{ id: string }>(c, "insert into finished_lots (branch_id, product_id, lot_no, received_on, bags_initial, cost_per_bag_minor, currency) values ($1,$2,'BIG',current_date,100000,0,'USD') returning id", [w.mog, w.dairy])).id;
      // old data that bypassed the limit: stock_moves.qty_bags is an int, two moves of 2 billion each
      for (let i = 0; i < 2; i++) {
        await c.query("insert into stock_moves (branch_id, product_id, lot_id, qty_bags, reason) values ($1,$2,$3,2000000000,'receipt')", [w.mog, w.dairy, lot]);
      }
      await as(c, w.owner.id);
      const rows = await all<{ bags: number }>(c, "select bags from stock_by_product where branch_id = $1 and product_id = $2", [w.mog, w.dairy]);
      expect(rows[0].bags).toBe(2147483647); // shown clamped instead of failing
      await all(c, "select * from stock_available where branch_id = $1", [w.mog]);
      await all(c, "select * from stock_by_lot where branch_id = $1", [w.mog]);
      await as(c, w.clerk.id);
      await all(c, "select * from stock_by_product");
    }));
});

describe("create_opening_receipt (+ Add stock)", () => {
  const lines = (...l: [string, number][]) => JSON.stringify(l.map(([product_id, bags]) => ({ product_id, bags })));

  it("the same request key creates one draft, not two", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.store.id);
      const key = crypto.randomUUID();
      const a = (await one<{ id: string }>(c, "select create_opening_receipt($1, $2::jsonb, $3) id", [w.mog, lines([w.dairy, 5]), key])).id;
      const b = (await one<{ id: string }>(c, "select create_opening_receipt($1, $2::jsonb, $3) id", [w.mog, lines([w.dairy, 5]), key])).id;
      expect(b).toBe(a);
      expect(await all(c, "select 1 from receipts where branch_id = $1 and source = 'manual'", [w.mog])).toHaveLength(1);
      expect(await all(c, "select 1 from receipt_lines where receipt_id = $1", [a])).toHaveLength(1);
      await c.query("select post_receipt($1)", [a]);
      expect(Number((await one<{ b: number }>(c, "select bags b from stock_by_product where branch_id=$1 and product_id=$2", [w.mog, w.dairy])).b)).toBe(5);
    }));

  it("a bad line leaves no empty draft behind, and the limit and roles are enforced", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.store.id);
      const draft = async (sql: string, args: unknown[]) => { await c.query("savepoint s"); const e = await errorOf(c, sql, args); await c.query("rollback to savepoint s"); return e; };
      expect(await draft("select create_opening_receipt($1, $2::jsonb, null)", [w.mog, lines([w.dairy, 5], [crypto.randomUUID(), 3])])).toMatch(/unknown product/);
      expect(await draft("select create_opening_receipt($1, $2::jsonb, null)", [w.mog, lines([w.dairy, 100001])])).toMatch(/1 to 100000/);
      expect(await draft("select create_opening_receipt($1, '[]'::jsonb, null)", [w.mog])).toMatch(/at least one/);
      expect(await all(c, "select 1 from receipts where branch_id = $1", [w.mog])).toHaveLength(0);
      await as(c, w.clerk.id);
      expect(await draft("select create_opening_receipt($1, $2::jsonb, null)", [w.mog, lines([w.dairy, 5])])).toMatch(/not allowed|permission/);
    }));
});
