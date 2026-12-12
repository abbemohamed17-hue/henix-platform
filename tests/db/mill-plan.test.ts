import { describe, expect, it } from "vitest";
import { all, as, asAdmin, asService, errorOf, inTx, one } from "./helpers";
import { makeWorld, receive, user } from "./world";
import type pg from "pg";

// D1 cost per bag, D2 production plan, D4 purchase suggestions: the inputs the database hands out.
async function mill(c: pg.PoolClient) {
  const w = await makeWorld(c);
  await c.query("update branches set is_active = true where id = $1", [w.ngo]);
  // a second mill, to prove one mill never sees the other's numbers
  const ksm = (await one<{ id: string }>(c,
    "insert into branches (code, name, kind, currency) values ('KSM','Kisumu','mill','KES') returning id")).id;
  const gate = await user(c, { role: "gate_clerk", branch: w.ngo, name: "Gate NGO" });
  const op = await user(c, { role: "production_operator", branch: w.ngo, name: "Operator NGO" });
  const millStore = await user(c, { role: "storekeeper", branch: w.ngo, name: "Store NGO" });
  const millClerk = await user(c, { role: "sales_clerk", branch: w.ngo, name: "Clerk NGO" });
  const millAcct = await user(c, { role: "accountant", branch: w.ngo, name: "Mill accountant", perms: ["mill"] });
  const ksmStore = await user(c, { role: "storekeeper", branch: ksm, name: "Store KSM" });
  const maize = (await one<{ id: string }>(c, "insert into materials (name, kind, bag_kg) values ('White maize','grain',90) returning id")).id;
  const soya = (await one<{ id: string }>(c, "insert into materials (name, kind) values ('Soya cake','protein') returning id")).id;
  const farmer = (await one<{ id: string }>(c,
    "insert into suppliers (branch_id, name, kind) values ($1,'Kiprono Farmers','farmer_group') returning id", [w.ngo])).id;
  const trader = (await one<{ id: string }>(c,
    "insert into suppliers (branch_id, name, kind) values ($1,'Unga Traders','trader') returning id", [w.ngo])).id;
  await c.query("insert into product_prices (product_id, branch_id, price_minor, currency, valid_from) values ($1,$2,400000,'KES', now() - interval '1 day')", [w.dairy, w.ngo]);
  return { ...w, ksm, gate, op, millStore, millClerk, millAcct, ksmStore, maize, soya, farmer, trader };
}
type M = Awaited<ReturnType<typeof mill>>;

async function deliver(c: pg.PoolClient, m: M, supplier: string, material: string, kg: number, price: number, day: string) {
  await as(c, m.gate.id);
  const id = (await one<{ id: string }>(c,
    "insert into deliveries (branch_id, supplier_id, material_id, gross_kg, tare_kg, received_on) values ($1,$2,$3,$4,0,$5) returning id",
    [m.ngo, supplier, material, kg, day])).id;
  await as(c, m.owner.id);
  await c.query("select accept_delivery($1, $2)", [id, price]);
  return id;
}

const prices = async (c: pg.PoolClient, m: M) =>
  Object.fromEntries((await all<{ material_id: string; price_per_kg_minor: string | null; source: string | null }>(c,
    "select * from mill_raw_prices($1)", [m.ngo])).map((r) => [r.material_id, [r.price_per_kg_minor === null ? null : Number(r.price_per_kg_minor), r.source]]));

describe("mill cost: raw prices per kg", () => {
  it("latest intake price, owner override wins and can be cleared; audited", () =>
    inTx(async (c) => {
      const m = await mill(c);
      await deliver(c, m, m.farmer, m.maize, 1000, 4000, "2026-11-01");
      await deliver(c, m, m.trader, m.maize, 1000, 4500, "2026-11-20");
      await as(c, m.owner.id);
      expect((await prices(c, m))[m.maize]).toEqual([4500, "intake"]);
      expect((await prices(c, m))[m.soya]).toEqual([null, null]);

      await c.query("select set_raw_price_override($1, $2, 4200)", [m.ngo, m.maize]);
      await c.query("select set_raw_price_override($1, $2, 4300)", [m.ngo, m.maize]);
      expect((await prices(c, m))[m.maize]).toEqual([4300, "override"]);
      await asAdmin(c);
      expect((await one<{ n: number }>(c, "select count(*)::int n from audit_log where table_name = 'raw_price_overrides'")).n).toBe(2);
      await as(c, m.owner.id);
      await c.query("select set_raw_price_override($1, $2, null)", [m.ngo, m.maize]);
      expect((await prices(c, m))[m.maize]).toEqual([4500, "intake"]);
      expect(await errorOf(c, "select set_raw_price_override($1, $2, -1)", [m.ngo, m.maize])).toMatch(/price per kg/);
      expect(await errorOf(c, "select set_raw_price_override($1, $2, 1)", [m.mog, m.maize])).toMatch(/not a mill/);
    }));

  it("who may read and write prices and settings", () =>
    inTx(async (c) => {
      const m = await mill(c);
      await deliver(c, m, m.farmer, m.maize, 1000, 4000, "2026-11-01");
      for (const u of [m.millStore, m.millAcct]) {
        await as(c, u.id);
        expect((await prices(c, m))[m.maize]).toEqual([4000, "intake"]);
      }
      for (const u of [m.op, m.gate, m.millClerk, m.ksmStore, m.clerk, m.acctAll]) {
        await as(c, u.id);
        expect(await errorOf(c, "select * from mill_raw_prices($1)", [m.ngo])).toMatch(/not allowed/);
      }
      for (const u of [m.millStore, m.op, m.millAcct, m.ksmStore]) {
        await as(c, u.id);
        expect(await errorOf(c, "select set_raw_price_override($1, $2, 1)", [m.ngo, m.maize])).toMatch(/not allowed/);
        expect(await errorOf(c, "select set_mill_plan_settings($1, 10, 14)", [m.ngo])).toMatch(/not allowed/);
        expect(await errorOf(c, "select set_product_margin_alert($1, $2, 10)", [m.ngo, m.dairy])).toMatch(/not allowed/);
        expect(await errorOf(c, "insert into mill_plan_settings (branch_id) values ($1)", [m.ngo])).toMatch(/permission denied/);
      }
      await as(c, null);
      expect(await errorOf(c, "select * from mill_raw_prices($1)", [m.ngo])).toMatch(/permission denied/);

      await as(c, m.owner.id);
      await c.query("select set_mill_plan_settings($1, 12, 21)", [m.ngo]);
      await c.query("select set_mill_plan_settings($1, 18, 10)", [m.ngo]);
      await c.query("select set_product_margin_alert($1, $2, 25)", [m.ngo, m.dairy]);
      expect(await errorOf(c, "select set_mill_plan_settings($1, 18, 0)", [m.ngo])).toMatch(/1 to 365/);
      await c.query("select set_raw_price_override($1, $2, 4100)", [m.ngo, m.maize]);
      // the mill's own staff read the settings; the other mill and Mogadishu see nothing
      await as(c, m.op.id);
      expect(await all(c, "select margin_alert_pct, cover_days from mill_plan_settings")).toEqual([{ margin_alert_pct: 18, cover_days: 10 }]);
      expect((await all(c, "select * from product_margin_alerts"))).toHaveLength(0);
      await as(c, m.millAcct.id);
      expect((await all(c, "select margin_alert_pct from product_margin_alerts"))).toEqual([{ margin_alert_pct: 25 }]);
      for (const u of [m.ksmStore, m.store, m.thrClerk]) {
        await as(c, u.id);
        expect(await all(c, "select * from mill_plan_settings")).toHaveLength(0);
        expect(await all(c, "select * from product_margin_alerts")).toHaveLength(0);
        expect(await all(c, "select * from raw_price_overrides")).toHaveLength(0);
      }
      await asAdmin(c);
      expect((await one<{ n: number }>(c,
        "select count(*)::int n from audit_log where table_name in ('mill_plan_settings', 'product_margin_alerts')")).n).toBe(3);
    }));
});

describe("mill plan: open orders and raw usage", () => {
  it("open demand counts undispatched orders of the mill only; usage is production consumption", () =>
    inTx(async (c) => {
      const m = await mill(c);
      await deliver(c, m, m.farmer, m.maize, 5000, 4000, "2026-11-01");
      await deliver(c, m, m.trader, m.soya, 3000, 6000, "2026-11-02");
      await as(c, m.owner.id);
      const r = (await one<{ id: string }>(c, "insert into recipes (branch_id, product_id) values ($1,$2) returning id", [m.ngo, m.dairy])).id;
      await c.query("insert into recipe_lines (recipe_id, branch_id, material_id, kg_per_tonne) values ($1,$2,$3,600),($1,$2,$4,400)", [r, m.ngo, m.maize, m.soya]);
      await as(c, m.op.id);
      const b = (await one<{ id: string }>(c, "select create_batch($1,$2,40,$3) as id", [m.ngo, m.dairy, r])).id;
      await c.query("select post_batch($1)", [b]);

      // two orders at the mill: one is dispatched, the other stays open
      await as(c, m.millClerk.id);
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Nakuru Dairy', null, null, null) as id", [m.ngo])).id;
      const lines = (n: number) => JSON.stringify([{ product_id: m.dairy, bags: n }]);
      await c.query("select create_order($1, $2, 'whatsapp', $3::jsonb, null) id", [m.ngo, cust, lines(7)]);
      const sent = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb, null) id", [m.ngo, cust, lines(5)])).id;
      await c.query("select confirm_order($1)", [sent]);
      await c.query("select post_dispatch($1, null, null, null, null)", [sent]);

      for (const u of [m.owner, m.op, m.millStore, m.millAcct]) {
        await as(c, u.id);
        const d = await all<{ product_id: string; bags: string; orders: number }>(c, "select * from mill_open_demand($1)", [m.ngo]);
        expect(d.map((x) => [x.product_id, Number(x.bags), x.orders])).toEqual([[m.dairy, 7, 1]]);
        const used = await all<{ material_id: string; used_kg: string }>(c, "select * from mill_raw_usage($1, 30) order by used_kg desc", [m.ngo]);
        expect(used.map((x) => Number(x.used_kg))).toEqual([1680, 1120]);
      }
      for (const u of [m.gate, m.millClerk, m.ksmStore, m.clerk]) {
        await as(c, u.id);
        expect(await errorOf(c, "select * from mill_open_demand($1)", [m.ngo])).toMatch(/not allowed/);
        expect(await errorOf(c, "select * from mill_raw_usage($1)", [m.ngo])).toMatch(/not allowed/);
      }
      await as(c, m.owner.id);
      expect(await errorOf(c, "select * from mill_raw_usage($1, 0)", [m.ngo])).toMatch(/days/);
      expect(await all(c, "select * from mill_open_demand($1)", [m.ksm])).toEqual([]);
    }));
});

describe("mill buy: supplier offers and lead time", () => {
  it("latest price per supplier in the last 180 days and lead days from notices", () =>
    inTx(async (c) => {
      const m = await mill(c);
      await deliver(c, m, m.farmer, m.maize, 1000, 4100, "2026-01-01");          // too old
      await deliver(c, m, m.farmer, m.maize, 1000, 4000, new Date(Date.now() - 20 * 864e5).toISOString().slice(0, 10));
      await as(c, m.owner.id);
      await c.query("insert into supplier_prices (branch_id, supplier_id, material_id, price_per_kg_minor, currency) values ($1,$2,$3,3900,'KES')", [m.ngo, m.trader, m.maize]);
      // a notice 3 days before the trader's delivery
      await asService(c);
      const nid = (await one<{ id: string }>(c, "select supplier_announce($1,$2,10,null,'KDA 1','',current_date,'') id", [m.trader, m.maize])).id;
      await asAdmin(c);
      await c.query("update supplier_notices set created_at = now() - interval '3 days' where id = $1", [nid]);
      await as(c, m.gate.id);
      const del = (await one<{ id: string }>(c,
        "insert into deliveries (branch_id, supplier_id, material_id, gross_kg, tare_kg) values ($1,$2,$3,900,0) returning id", [m.ngo, m.trader, m.maize])).id;
      await c.query("select close_notice($1,$2,'received')", [nid, del]);

      await as(c, m.millStore.id);
      const o = await all<{ supplier: string; price_per_kg_minor: string; source: string; lead_days: string | null; notices: number }>(c,
        "select * from mill_supplier_offers($1) order by supplier", [m.ngo]);
      expect(o.map((x) => [x.supplier, Number(x.price_per_kg_minor), x.source, x.lead_days === null ? null : Number(x.lead_days), x.notices])).toEqual([
        ["Kiprono Farmers", 4000, "intake", null, 0],
        ["Unga Traders", 3900, "price list", 3, 1],
      ]);
      for (const u of [m.op, m.ksmStore, m.gate]) {
        await as(c, u.id);
        expect(await errorOf(c, "select * from mill_supplier_offers($1)", [m.ngo])).toMatch(/not allowed/);
      }
    }));
});

describe("days left on /stock: bags sold recently", () => {
  it("dispatches of the branch in the last days, other branches refused", () =>
    inTx(async (c) => {
      const m = await mill(c);
      await receive(c, m, [{ product: m.dairy, bags: 20 }]);
      await as(c, m.clerk.id);
      const cust = (await one<{ id: string }>(c, "select create_customer($1, 'Farm A', null, null, null) as id", [m.mog])).id;
      const o = (await one<{ id: string }>(c, "select create_order($1, $2, 'whatsapp', $3::jsonb, null) id",
        [m.mog, cust, JSON.stringify([{ product_id: m.dairy, bags: 6 }])])).id;
      await c.query("select confirm_order($1)", [o]);
      await c.query("select post_dispatch($1, null, null, null, null)", [o]);
      for (const u of [m.clerk, m.store, m.owner, m.acctAll]) {
        await as(c, u.id);
        const r = await all<{ product_id: string; bags: string }>(c, "select * from product_sold_recent($1, 30)", [m.mog]);
        expect(r.map((x) => [x.product_id, Number(x.bags)])).toEqual([[m.dairy, 6]]);
      }
      for (const u of [m.thrClerk, m.acct, m.millStore, m.inactive]) {
        await as(c, u.id);
        expect(await errorOf(c, "select * from product_sold_recent($1, 30)", [m.mog])).toMatch(/not allowed/);
      }
    }));
});
