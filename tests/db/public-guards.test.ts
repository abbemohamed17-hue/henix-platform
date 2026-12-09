import { describe, expect, it } from "vitest";
import { as, asAdmin, asService, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive } from "./world";

const lines = (...l: [string, number][]) => JSON.stringify(l.map(([product_id, bags]) => ({ product_id, bags })));
const repeat = (id: string, bags: number, n: number) => lines(...Array.from({ length: n }, () => [id, bags] as [string, number]));

describe("public order size cap", () => {
  it("repeating one product cannot get past the 5000 bag cap (link, shop, customer page)", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 40 }]);
      await as(c, w.clerk.id);
      const tok = (await one<{ t: string }>(c, "select create_order_link($1) t", [w.mog])).t;
      await asService(c);
      expect(await errorOf(c, "select public_submit_order($1,'Hodan','615551234',$2::jsonb)", [tok, repeat(w.dairy, 5000, 30)])).toMatch(/whole number/);
      expect(await errorOf(c, "select public_shop_order('MOG', null, 'Hodan', '615551234', $1::jsonb, null)", [repeat(w.dairy, 5000, 30)])).toMatch(/whole number/);
      expect(await errorOf(c, "select public_submit_order($1,'Hodan','615551234',$2::jsonb)", [tok, repeat(w.dairy, 2501, 2)])).toMatch(/whole number/);
      // 5000 in total still passes the cap (it then needs no stock at order time)
      expect(await errorOf(c, "select public_submit_order($1,'Hodan','615551234',$2::jsonb)", [tok, repeat(w.dairy, 1000, 5)])).toBeNull();
    }));
});

describe("public functions are for the service key only", () => {
  it("a logged-in user cannot call any public_* function", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await asAdmin(c);
      const fns = (await c.query(
        `select p.oid::regprocedure::text f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname like 'public\\_%'`)).rows as { f: string }[];
      expect(fns.length).toBeGreaterThan(8);
      for (const user of [w.owner.id, w.clerk.id, null]) {
        await as(c, user);
        for (const { f } of fns) {
          const ok = (await one<{ ok: boolean }>(c, "select has_function_privilege(current_user, $1::regprocedure, 'execute') ok", [f])).ok;
          expect(ok, f).toBe(false);
        }
      }
      await as(c, w.owner.id);
      expect(await errorOf(c, "select public_customer_order('x'::text, '[]'::jsonb, null, gen_random_uuid())")).toMatch(/permission denied/);
      await asService(c);
      for (const { f } of fns) {
        expect((await one<{ ok: boolean }>(c, "select has_function_privilege('service_role', $1::regprocedure, 'execute') ok", [f])).ok, f).toBe(true);
      }
    }));
});

describe("walk-in customer", () => {
  it("cannot be deactivated, un-flagged or given a credit limit; normal customers are unchanged", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await as(c, w.clerk.id);
      await c.query("select post_counter_sale($1, $2::jsonb, null, 'cash')", [w.mog, lines([w.dairy, 1])]);
      const wi = (await one<{ id: string }>(c, "select id from customers where is_walk_in and branch_id = $1", [w.mog])).id;
      expect(await errorOf(c, "update customers set is_active = false where id = $1", [wi])).toMatch(/cannot be deactivated/);
      expect(await errorOf(c, "update customers set is_walk_in = false where id = $1", [wi])).toMatch(/must stay/);
      expect(await errorOf(c, "update customers set credit_limit_minor = 1000 where id = $1", [wi])).toMatch(/credit limit/);
      await c.query("select post_counter_sale($1, $2::jsonb, null, 'cash')", [w.mog, lines([w.dairy, 1])]);
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm A') id", [w.mog])).id;
      expect(await errorOf(c, "update customers set credit_limit_minor = 5000 where id = $1", [cust])).toBeNull();
      expect(await errorOf(c, "update customers set is_active = false where id = $1", [cust])).toBeNull();
    }));
});

describe("delivery runs and cancelled invoices", () => {
  async function setup(c: Parameters<Parameters<typeof inTx>[0]>[0]) {
    const w = await makeWorld(c);
    await receive(c, w, [{ product: w.dairy, bags: 10 }]);
    await as(c, w.clerk.id);
    const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm A', '+252615555555') id", [w.mog])).id;
    const dsps: string[] = [];
    for (let i = 0; i < 2; i++) {
      const ord = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb) id", [w.mog, cust, lines([w.dairy, 2])])).id;
      await c.query("select confirm_order($1)", [ord]);
      await c.query("select post_dispatch($1, null, null, null)", [ord]);
      dsps.push((await one<{ id: string }>(c, "select id from dispatches where order_id = $1", [ord])).id);
    }
    await as(c, w.store.id);
    const veh = (await one<{ id: string }>(c, "insert into vehicles (branch_id, plate) values ($1,'KDA 100X') returning id", [w.mog])).id;
    return { w, dsps, veh };
  }
  const voidFor = async (c: Parameters<Parameters<typeof inTx>[0]>[0], w: Awaited<ReturnType<typeof makeWorld>>, dsp: string) => {
    await as(c, w.owner.id);
    const inv = (await one<{ id: string }>(c, "select id from invoices where dispatch_id = $1", [dsp])).id;
    await c.query("select void_invoice($1, 'wrong order', true)", [inv]);
  };

  it("a run refuses a cancelled invoice, and a stop cannot be delivered once its invoice is cancelled", () =>
    inTx(async (c) => {
      const { w, dsps, veh } = await setup(c);
      await voidFor(c, w, dsps[0]);
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select plan_delivery_run($1, null, $2::uuid[])", [veh, [dsps[0]]])).toMatch(/cancelled invoice/);
      const run = (await one<{ id: string }>(c, "select plan_delivery_run($1, null, $2::uuid[]) id", [veh, [dsps[1]]])).id;
      await c.query("select start_delivery_run($1)", [run]);
      const stop = (await one<{ id: string }>(c, "select id from delivery_stops where run_id = $1", [run])).id;
      await voidFor(c, w, dsps[1]);
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select close_delivery_stop($1, true, 'Ali')", [stop])).toMatch(/cancelled invoice/);
      // it can still be closed as not delivered
      expect(await errorOf(c, "select close_delivery_stop($1, false, null, 'invoice cancelled')", [stop])).toBeNull();
    }));

  it("long receiver names and notes are cut to fit the table, not rejected", () =>
    inTx(async (c) => {
      const { w, dsps, veh } = await setup(c);
      await as(c, w.clerk.id);
      const run = (await one<{ id: string }>(c, "select plan_delivery_run($1, null, $2::uuid[]) id", [veh, [dsps[0]]])).id;
      await c.query("select start_delivery_run($1)", [run]);
      const stop = (await one<{ id: string }>(c, "select id from delivery_stops where run_id = $1", [run])).id;
      await c.query("select close_delivery_stop($1, true, repeat('r', 200), repeat('n', 900))", [stop]);
      const s = await one<{ r: number; n: number }>(c, "select length(received_by) r, length(note) n from delivery_stops where id = $1", [stop]);
      expect(s).toEqual({ r: 80, n: 300 });
    }));
});

describe("order link WhatsApp number", () => {
  it("is null when WhatsApp is off for the branch", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await as(c, w.clerk.id);
      const tok = (await one<{ t: string }>(c, "select create_order_link($1) t", [w.mog])).t;
      await asService(c);
      const on = (await one<{ j: { branch: { whatsapp: string | null } } }>(c, "select public_order_link($1) j", [tok])).j;
      expect(on.branch.whatsapp).toBe("+252610000000");
      await asAdmin(c);
      await c.query("update branches set whatsapp_enabled = false where id = $1", [w.mog]);
      await asService(c);
      const off = (await one<{ j: { branch: { whatsapp: string | null } } }>(c, "select public_order_link($1) j", [tok])).j;
      expect(off.branch.whatsapp).toBeNull();
      await asAdmin(c);
      await c.query("update branches set whatsapp_enabled = true, whatsapp_number = null where id = $1", [w.mog]);
      await asService(c);
      expect((await one<{ j: { branch: { whatsapp: string | null } } }>(c, "select public_order_link($1) j", [tok])).j.branch.whatsapp).toBeNull();
    }));
});

describe("counter sale with a total of 0", () => {
  it("posts with no payment row instead of failing", () =>
    inTx(async (c) => {
      const w = await makeWorld(c);
      await receive(c, w, [{ product: w.dairy, bags: 10 }]);
      await asAdmin(c);
      await c.query("insert into product_prices (product_id, branch_id, price_minor, currency, valid_from) values ($1,$2,0,'USD', now())", [w.layers, w.mog]);
      await receive(c, w, [{ product: w.layers, bags: 5 }]);
      await as(c, w.clerk.id);
      const r = await one<{ s: { total_minor: number; payment_id: string | null } }>(c,
        "select post_counter_sale($1, $2::jsonb, null, 'cash') s", [w.mog, lines([w.layers, 1])]);
      expect(Number(r.s.total_minor)).toBe(0);
      expect(r.s.payment_id).toBeNull();
      const paid = await one<{ n: number }>(c, "select count(*)::int n from customer_payments");
      expect(paid.n).toBe(0);
    }));
});
