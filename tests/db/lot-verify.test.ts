import { describe, expect, it } from "vitest";
import type pg from "pg";
import { all, as, asAdmin, asService, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive, type World } from "./world";

type Code = { lot_id: string; token: string; scan_count: number; last_scanned_at: string | null };

async function mogLot(c: pg.PoolClient, w: World) {
  const r = await receive(c, w, [{ product: w.dairy, bags: 40, cost: 1700 }]);
  await asAdmin(c);
  return one<Code & { lot_no: string }>(c,
    `select v.*, l.lot_no from receipt_lines rl join finished_lots l on l.id = rl.finished_lot_id
       join lot_verify_codes v on v.lot_id = l.id where rl.receipt_id = $1`, [r]);
}

const verify = async (c: pg.PoolClient, token: string, ip = "10.0.0.1") => {
  await asService(c);
  return (await one<{ v: Record<string, unknown> }>(c, "select verify_lot($1, $2) as v", [token, ip])).v;
};

describe("lot verify codes (QR authenticity)", () => {
  it("every new lot gets its own long random code", async () => {
    await inTx(async (c) => {
      const w = await makeWorld(c);
      const a = await mogLot(c, w);
      const b = await mogLot(c, w);
      expect(a.token).toMatch(/^[0-9a-f]{48}$/);
      expect(b.token).not.toBe(a.token);
      expect(a.scan_count).toBe(0);
    });
  });

  it("the public check shows only the allowed fields and counts the scan", async () => {
    await inTx(async (c) => {
      const w = await makeWorld(c);
      const lot = await mogLot(c, w);
      await asAdmin(c);
      await c.query("update products set shelf_life_days = 30 where id = $1", [w.dairy]);
      const v = await verify(c, lot.token);
      expect(Object.keys(v).sort()).toEqual(
        ["bag_size_kg", "best_before", "lot_no", "produced_on", "product", "product_so", "state"]);
      expect(v.state).toBe("genuine");
      expect(v.product).toBe("Dairy Meal 70kg");
      expect(Number(v.bag_size_kg)).toBe(70);
      expect(v.lot_no).toBe(lot.lot_no);
      const made = new Date(`${v.produced_on}T00:00:00Z`);
      made.setUTCDate(made.getUTCDate() + 30);
      expect(v.best_before).toBe(made.toISOString().slice(0, 10));
      // no cost, stock, price, customer or branch data anywhere in the answer
      const text = JSON.stringify(v);
      expect(text).not.toMatch(/1700|cost|price|bags_|customer|branch|USD/);

      await verify(c, lot.token);
      await asAdmin(c);
      const after = await one<Code>(c, "select * from lot_verify_codes where lot_id = $1", [lot.lot_id]);
      expect(after.scan_count).toBe(2);
      expect(after.last_scanned_at).not.toBeNull();
    });
  });

  it("uses the production day of the batch when the lot came from the mill", async () => {
    await inTx(async (c) => {
      const w = await makeWorld(c);
      await asAdmin(c);
      const batch = (await one<{ id: string }>(c,
        "insert into batches (branch_id, product_id, produced_on, bags_out) values ($1,$2,'2026-10-05',100) returning id", [w.ngo, w.layers])).id;
      const lot = (await one<{ id: string }>(c,
        `insert into finished_lots (branch_id, product_id, lot_no, batch_no, received_on, bags_initial, cost_per_bag_minor, currency, batch_id)
         values ($1,$2,'BAT-NGO-TEST-1','BAT-NGO-TEST-1','2026-10-07',100,90000,'KES',$3) returning id`, [w.ngo, w.layers, batch])).id;
      // the same bags received in Mogadishu: the Mogadishu lot carries the mill lot as batch number
      const mog = (await one<{ id: string }>(c,
        `insert into finished_lots (branch_id, product_id, lot_no, batch_no, received_on, bags_initial, cost_per_bag_minor, currency)
         values ($1,$2,'LOT-MOG-TEST-1','BAT-NGO-TEST-1','2026-10-20',100,700,'USD') returning id`, [w.mog, w.layers])).id;
      const tokens = await all<{ lot_id: string; token: string }>(c,
        "select lot_id, token from lot_verify_codes where lot_id in ($1, $2)", [lot, mog]);
      for (const t of tokens) {
        const v = await verify(c, t.token);
        expect(v.produced_on).toBe("2026-10-05");
        expect(v.best_before).toBe("2027-01-03");
      }
      // the label screen in Mogadishu prints the same dates, and sees only its own lot
      await as(c, w.store.id);
      const rows = await all<{ lot_id: string; produced_on: Date; token: string }>(c,
        "select lot_id, to_char(produced_on, 'YYYY-MM-DD') as produced_on, to_char(best_before, 'YYYY-MM-DD') as best_before, token from lot_labels where lot_id in ($1, $2)", [lot, mog]);
      expect(rows).toEqual([expect.objectContaining({ lot_id: mog, produced_on: "2026-10-05", best_before: "2027-01-03" })]);
      await as(c, w.thrClerk.id);
      expect(await all(c, "select * from lot_labels where lot_id = $1", [mog])).toHaveLength(0);
      expect((await one<{ d: string | null }>(c, "select lot_made_on($1) as d", [mog])).d).toBeNull();
    });
  });

  it("an unknown or short token is not genuine and counts nothing", async () => {
    await inTx(async (c) => {
      const w = await makeWorld(c);
      const lot = await mogLot(c, w);
      expect(await verify(c, "f".repeat(48))).toEqual({ state: "unknown" });
      expect(await verify(c, "abc")).toEqual({ state: "unknown" });
      expect(await verify(c, lot.token.slice(0, 47))).toEqual({ state: "unknown" });
      await asAdmin(c);
      expect((await one<Code>(c, "select * from lot_verify_codes where lot_id = $1", [lot.lot_id])).scan_count).toBe(0);
    });
  });

  it("rate limits per address: 60 checks in 10 minutes", async () => {
    await inTx(async (c) => {
      const w = await makeWorld(c);
      const lot = await mogLot(c, w);
      await asAdmin(c);
      await c.query("delete from rate_limit_hits where key like 'verify-ip:%'");
      for (let i = 0; i < 60; i++) expect((await verify(c, "0".repeat(48), "10.9.9.9")).state).toBe("unknown");
      expect(await verify(c, lot.token, "10.9.9.9")).toEqual({ state: "limited" });
      expect((await verify(c, lot.token, "10.9.9.10")).state).toBe("genuine");
      await asAdmin(c);
      // the limited check did not count as a scan
      expect((await one<Code>(c, "select * from lot_verify_codes where lot_id = $1", [lot.lot_id])).scan_count).toBe(1);
    });
  });

  it("only the server (service role) may run the check", async () => {
    await inTx(async (c) => {
      const w = await makeWorld(c);
      const lot = await mogLot(c, w);
      await as(c, null);
      expect(await errorOf(c, "select verify_lot($1, '1.1.1.1')", [lot.token])).toMatch(/permission denied/);
      await as(c, w.owner.id);
      expect(await errorOf(c, "select verify_lot($1, '1.1.1.1')", [lot.token])).toMatch(/permission denied/);
    });
  });

  it("staff of another branch cannot read the codes; nobody can change them", async () => {
    await inTx(async (c) => {
      const w = await makeWorld(c);
      const lot = await mogLot(c, w);
      const read = async (uid: string | null) => {
        await as(c, uid);
        return all<Code>(c, "select * from lot_verify_codes where lot_id = $1", [lot.lot_id]);
      };
      expect(await read(w.owner.id)).toHaveLength(1);
      expect(await read(w.store.id)).toHaveLength(1);
      expect(await read(w.thrClerk.id)).toHaveLength(0);
      expect(await read(w.inactive.id)).toHaveLength(0);
      expect(await read(w.acct.id)).toHaveLength(0);
      await as(c, null);
      expect(await errorOf(c, "select * from lot_verify_codes")).toMatch(/permission denied/);

      for (const uid of [w.owner.id, w.store.id]) {
        await as(c, uid);
        expect(await errorOf(c, "update lot_verify_codes set scan_count = 999 where lot_id = $1", [lot.lot_id])).toMatch(/permission denied/);
        expect(await errorOf(c, "insert into lot_verify_codes (lot_id, branch_id) values ($1, $2)", [lot.lot_id, w.mog])).toMatch(/permission denied/);
        expect(await errorOf(c, "delete from lot_verify_codes where lot_id = $1", [lot.lot_id])).toMatch(/permission denied/);
      }
    });
  });
});
