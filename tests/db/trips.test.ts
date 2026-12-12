import type pg from "pg";
import { describe, expect, it } from "vitest";
import { all, as, asAdmin, asService, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive } from "./world";

const lines = (...l: [string, number][]) => JSON.stringify(l.map(([product_id, bags]) => ({ product_id, bags })));

/** Two dispatched orders in MOG (customers in two areas), as the clerk. */
async function setup(c: pg.PoolClient) {
  const w = await makeWorld(c);
  await receive(c, w, [{ product: w.dairy, bags: 20 }, { product: w.layers, bags: 20 }]);
  await as(c, w.clerk.id);
  const custA = (await one<{ id: string }>(c, "select create_customer($1, 'Farm A', '+252615555555') id", [w.mog])).id;
  const custB = (await one<{ id: string }>(c, "select create_customer($1, 'Farm B', '+252616666666') id", [w.mog])).id;
  await c.query("update customers set area = 'Hodan', location = 'Near the market' where id = $1", [custA]);
  await c.query("update customers set area = 'Wadajir' where id = $1", [custB]);
  const dsps: string[] = []; const ords: string[] = [];
  for (const [cust, l] of [[custA, lines([w.dairy, 3], [w.layers, 2])], [custB, lines([w.dairy, 1])]] as const) {
    const ord = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb) id", [w.mog, cust, l])).id;
    await c.query("select confirm_order($1)", [ord]);
    await c.query("select post_dispatch($1, null, null, null)", [ord]);
    ords.push(ord);
    dsps.push((await one<{ id: string }>(c, "select id from dispatches where order_id = $1", [ord])).id);
  }
  const plan = async (d: string[]) => (await one<{ id: string }>(c,
    "select plan_trip($1, null, null, 'KDA 200Y', null, 'Driver Ali', '+252617777777', 'Hodan', null, $2::uuid[]) id", [w.mog, d])).id;
  return { w, dsps, ords, plan };
}

async function linkFor(c: pg.PoolClient, run: string) {
  return (await one<{ t: string }>(c, "select trip_link($1) t", [run])).t;
}
async function publicTrip(c: pg.PoolClient, token: string) {
  await asService(c);
  return (await one<{ j: Record<string, unknown> | null }>(c, "select public_trip($1) j", [token])).j;
}

describe("delivery trips and driver link", () => {
  it("plans a trip with a written vehicle and driver; stops get the order; dispatch gets the plate", () =>
    inTx(async (c) => {
      const { w, dsps, plan } = await setup(c);
      const run = await plan(dsps);
      const r = await one<{ number: string; vehicle_text: string; driver_name: string; area: string }>(c,
        "select number, vehicle_text, driver_name, area from delivery_runs where id = $1", [run]);
      expect(r).toMatchObject({ vehicle_text: "KDA 200Y", driver_name: "Driver Ali", area: "Hodan" });
      expect(r.number).toMatch(/^DR-MOG-/);
      expect((await all(c, "select seq from delivery_stops where run_id = $1 order by seq", [run])).length).toBe(2);
      expect((await one<{ p: string }>(c, "select vehicle_plate p from dispatches where id = $1", [dsps[0]])).p).toBe("KDA 200Y");
      expect(await errorOf(c, "select plan_trip($1, null, null, null, null, null, null, null, null, $2::uuid[])", [w.mog, [dsps[0]]]))
        .toMatch(/pick a vehicle/);
      expect(await errorOf(c, "select add_trip_stops($1, $2::uuid[])", [run, [dsps[0]]])).toBeNull(); // already on it: skipped
      const other = await plan([]);
      expect(await errorOf(c, "select add_trip_stops($1, $2::uuid[])", [other, [dsps[0]]])).toMatch(/already on a run/);
    }));

  it("reorders and removes stops while the trip is planned", () =>
    inTx(async (c) => {
      const { dsps, plan } = await setup(c);
      const run = await plan(dsps);
      const [s1, s2] = (await all<{ id: string }>(c, "select id from delivery_stops where run_id = $1 order by seq", [run])).map((x) => x.id);
      await c.query("select move_trip_stop($1, true)", [s2]);
      expect((await all<{ id: string }>(c, "select id from delivery_stops where run_id = $1 order by seq", [run])).map((x) => x.id)).toEqual([s2, s1]);
      await c.query("select remove_trip_stop($1)", [s2]);
      expect(await all(c, "select seq from delivery_stops where run_id = $1", [run])).toEqual([{ seq: 1 }]);
    }));

  it("the link shows only its own stops, bags per product and no money", () =>
    inTx(async (c) => {
      const { w, dsps, plan } = await setup(c);
      const run = await plan([dsps[0]]);
      await plan([dsps[1]]);
      const token = await linkFor(c, run);
      expect(token.length).toBeGreaterThanOrEqual(64);
      expect(await linkFor(c, run)).toBe(token); // reused while valid
      const j = await publicTrip(c, token);
      expect(j?.state).toBe("ok");
      const stops = j!.stops as { customer: string; area: string; address: string; lines: { product: string; bags: number }[] }[];
      expect(stops.map((s) => s.customer)).toEqual(["Farm A"]);
      expect(stops[0]).toMatchObject({ area: "Hodan", address: "Near the market" });
      expect(stops[0].lines).toEqual([{ product: "Dairy Meal 70kg", bags: 3 }, { product: "Layers Mash 50kg", bags: 2 }]);
      expect(j!.load).toEqual([{ product: "Dairy Meal 70kg", bags: 3 }, { product: "Layers Mash 50kg", bags: 2 }]);
      const text = JSON.stringify(j);
      expect(text).not.toMatch(/Farm B|price|minor|balance|cost|2500|2000|credit/i);
      expect(text).not.toContain(w.mog);
      // a wrong or short token gives nothing
      expect(await publicTrip(c, token.slice(0, -2) + "zz")).toBeNull();
      expect(await publicTrip(c, "abc")).toBeNull();
    }));

  it("an expired or stopped link is refused and cannot close stops", () =>
    inTx(async (c) => {
      const { w, dsps, plan } = await setup(c);
      const run = await plan(dsps);
      const token = await linkFor(c, run);
      const stop = (await one<{ id: string }>(c, "select id from delivery_stops where run_id = $1 order by seq limit 1", [run])).id;
      await asAdmin(c);
      expect((await one<{ e: boolean }>(c,
        "select expires_at between now() + interval '71 hours' and now() + interval '73 hours' e from delivery_trip_links where token = $1", [token])).e).toBe(true);
      await c.query("update delivery_trip_links set expires_at = now() - interval '1 minute' where token = $1", [token]);
      expect(await publicTrip(c, token)).toEqual({ state: "expired" });
      expect(await errorOf(c, "select public_trip_close_stop($1, $2, true, 'Ali', null)", [token, stop])).toMatch(/link expired/);
      expect(await errorOf(c, "select public_trip_photo_key($1, $2)", [token, stop])).toMatch(/link expired/);
      // a new link works; stopping it refuses it again
      await as(c, w.clerk.id);
      const t2 = await linkFor(c, run);
      expect(t2).not.toBe(token);
      await c.query("select revoke_trip_links($1)", [run]);
      expect(await publicTrip(c, t2)).toEqual({ state: "expired" });
    }));

  it("the driver marks a stop delivered once; the order becomes delivered; the trip closes", () =>
    inTx(async (c) => {
      const { w, dsps, ords, plan } = await setup(c);
      const run = await plan(dsps);
      const token = await linkFor(c, run);
      const [s1, s2] = (await all<{ id: string }>(c, "select id from delivery_stops where run_id = $1 order by seq", [run])).map((x) => x.id);
      await asService(c);
      const key = (await one<{ k: string }>(c, "select public_trip_photo_key($1, $2) k", [token, s1])).k;
      expect(key).toBe(`${w.mog}/${run}/${s1}`);
      expect(await errorOf(c, "select public_trip_close_stop($1, $2, true, '', null)", [token, s1])).toMatch(/who received/);
      expect(await errorOf(c, "select public_trip_close_stop($1, $2, true, 'Ali', null, $3)", [token, s1, `${w.mog}/${run}/${s2}.jpg`])).toMatch(/photo not accepted/);
      expect((await one<{ r: string }>(c, "select public_trip_close_stop($1, $2, true, 'Ali Farm', null, $3) r", [token, s1, `${key}.jpg`])).r).toBe("delivered");
      expect(await errorOf(c, "select public_trip_close_stop($1, $2, true, 'Ali', null)", [token, s1])).toMatch(/already closed/);
      expect(await errorOf(c, "select public_trip_close_stop($1, $2, false, null, 'x')", [token, s1])).toMatch(/already closed/);
      expect(await errorOf(c, "select public_trip_photo_key($1, $2)", [token, s1])).toMatch(/already closed/);
      await asAdmin(c);
      const s = await one(c, "select status, received_by, photo_path, closed_via from delivery_stops where id = $1", [s1]);
      expect(s).toEqual({ status: "delivered", received_by: "Ali Farm", photo_path: `${key}.jpg`, closed_via: "link" });
      const o = await one<{ status: string; delivered: boolean }>(c, "select status, delivered_at is not null delivered from orders where id = $1", [ords[0]]);
      expect(o).toEqual({ status: "delivered", delivered: true });
      expect((await one<{ status: string }>(c, "select status from delivery_runs where id = $1", [run])).status).toBe("on_the_way");
      // audited
      expect((await one<{ n: number }>(c, "select count(*)::int n from audit_log where table_name = 'delivery_stops' and row_id = $1::text", [s1])).n)
        .toBeGreaterThanOrEqual(2);
      await asService(c);
      expect(await errorOf(c, "select public_trip_close_stop($1, $2, false, null, '')", [token, s2])).toMatch(/why it was not/);
      await c.query("select public_trip_close_stop($1, $2, false, null, 'Shop closed')", [token, s2]);
      await asAdmin(c);
      expect((await one<{ status: string }>(c, "select status from delivery_runs where id = $1", [run])).status).toBe("done");
      expect((await one<{ status: string }>(c, "select status from orders where id = $1", [ords[1]])).status).toBe("loaded");
      // the failed drop can go on a new trip
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select plan_trip($1, null, null, 'KDA 1', null, null, null, null, null, $2::uuid[])", [w.mog, [dsps[1]]])).toBeNull();
      // a delivered one cannot
      expect(await errorOf(c, "select plan_trip($1, null, null, 'KDA 1', null, null, null, null, null, $2::uuid[])", [w.mog, [dsps[0]]])).toMatch(/already delivered/);
    }));

  it("a stop of another trip cannot be closed with this trip's link", () =>
    inTx(async (c) => {
      const { dsps, plan } = await setup(c);
      const run1 = await plan([dsps[0]]);
      const run2 = await plan([dsps[1]]);
      const token = await linkFor(c, run1);
      const other = (await one<{ id: string }>(c, "select id from delivery_stops where run_id = $1", [run2])).id;
      await asService(c);
      expect(await errorOf(c, "select public_trip_close_stop($1, $2, true, 'Ali', null)", [token, other])).toMatch(/stop not found/);
      expect(await errorOf(c, "select public_trip_photo_key($1, $2)", [token, other])).toMatch(/stop not found/);
    }));

  it("is rate limited per link", () =>
    inTx(async (c) => {
      const { dsps, plan } = await setup(c);
      const run = await plan(dsps);
      const token = await linkFor(c, run);
      await asService(c);
      await c.query("select public_trip($1) from generate_series(1, 300)", [token]);
      expect(await publicTrip(c, token)).toEqual({ state: "busy" });
      const stop = (await one<{ id: string }>(c, "select id from delivery_stops where run_id = $1 order by seq limit 1", [run])).id;
      // 60 actions per 10 minutes per link, then refused (a refused call rolls back, so the hits are written here)
      await asAdmin(c);
      const id = (await one<{ id: string }>(c, "select id from delivery_trip_links where token = $1", [token])).id;
      await c.query("insert into rate_limit_hits (key) select $1 from generate_series(1, 60)", [`trip-act:${id}`]);
      await asService(c);
      expect(await errorOf(c, "select public_trip_close_stop($1, $2, true, 'Ali', null)", [token, stop])).toMatch(/too many/);
    }));

  it("keeps branches apart and refuses wrong roles and anonymous callers", () =>
    inTx(async (c) => {
      const { w, dsps, plan } = await setup(c);
      const run = await plan(dsps);
      const token = await linkFor(c, run);
      const stop = (await one<{ id: string }>(c, "select id from delivery_stops where run_id = $1 order by seq limit 1", [run])).id;
      await as(c, w.thrClerk.id);
      expect((await one<{ n: number }>(c, "select count(*)::int n from delivery_trip_links")).n).toBe(0);
      expect(await errorOf(c, "select trip_link($1)", [run])).toMatch(/not allowed/);
      expect(await errorOf(c, "select revoke_trip_links($1)", [run])).toMatch(/not allowed/);
      expect(await errorOf(c, "select add_trip_stops($1, $2::uuid[])", [run, [dsps[0]]])).toMatch(/not allowed/);
      expect(await errorOf(c, "select remove_trip_stop($1)", [stop])).toMatch(/not allowed/);
      expect(await errorOf(c, "select move_trip_stop($1, true)", [stop])).toMatch(/not allowed/);
      expect(await errorOf(c, "select plan_trip($1, null, null, 'KDA 1', null, null, null, null, null, $2::uuid[])", [w.mog, [dsps[0]]])).toMatch(/not allowed/);
      // a THR trip cannot take MOG dispatches
      expect(await errorOf(c, "select plan_trip($1, null, null, 'KDA 1', null, null, null, null, null, $2::uuid[])", [w.thr, [dsps[0]]])).toMatch(/not found in this branch/);
      // the accountant sees no links; a staff user cannot call the public functions
      await as(c, w.acctAll.id);
      expect((await one<{ n: number }>(c, "select count(*)::int n from delivery_trip_links")).n).toBe(0);
      await as(c, w.clerk.id);
      expect(await errorOf(c, "select public_trip($1)", [token])).toMatch(/permission denied/);
      expect(await errorOf(c, "select public_trip_close_stop($1, $2, true, 'x', null)", [token, stop])).toMatch(/permission denied/);
      expect(await errorOf(c, "insert into delivery_trip_links (branch_id, run_id) values ($1, $2)", [w.mog, run])).toMatch(/row-level security|permission denied/);
      await as(c, null);
      expect(await errorOf(c, "select public_trip($1)", [token])).toMatch(/permission denied/);
    }));

  it("staff close_delivery_stop also marks the order delivered", () =>
    inTx(async (c) => {
      const { dsps, ords, plan } = await setup(c);
      const run = await plan([dsps[0]]);
      await c.query("select start_delivery_run($1)", [run]);
      const stop = (await one<{ id: string }>(c, "select id from delivery_stops where run_id = $1", [run])).id;
      await c.query("select close_delivery_stop($1, true, 'Ali')", [stop]);
      expect((await one<{ status: string }>(c, "select status from orders where id = $1", [ords[0]])).status).toBe("delivered");
      expect((await one<{ v: string }>(c, "select closed_via v from delivery_stops where id = $1", [stop])).v).toBe("staff");
    }));
});
