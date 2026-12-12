// D3 least-cost recipe: nutrient values, current prices, recipe limits, draft recipes.
import { describe, expect, it } from "vitest";
import type pg from "pg";
import { all, as, asAdmin, errorOf, inTx, one } from "./helpers";
import { makeWorld, user } from "./world";

async function setup(c: pg.PoolClient) {
  const w = await makeWorld(c);
  // a second mill, to prove one mill cannot see the other's prices and limits
  const ng2 = (await one<{ id: string }>(c,
    "insert into branches (code, name, kind, currency) values ('NGT','Second mill','mill','KES') returning id")).id;
  const op = await user(c, { role: "production_operator", branch: w.ngo, name: "Operator NGO" });
  const op2 = await user(c, { role: "production_operator", branch: ng2, name: "Operator NG2" });
  const ngoStore = await user(c, { role: "storekeeper", branch: w.ngo, name: "Store NGO" });
  const gate = await user(c, { role: "gate_clerk", branch: w.ngo, name: "Gate NGO" });
  const millAcct = await user(c, { role: "accountant", branch: w.ngo, name: "Mill accountant", perms: ["mill"] });
  const maize = (await one<{ id: string }>(c, "insert into materials (name, kind) values ('Maize','grain') returning id")).id;
  const soya = (await one<{ id: string }>(c, "insert into materials (name, kind) values ('Soya meal','protein') returning id")).id;
  await as(c, w.owner.id);
  const recipe = (await one<{ id: string }>(c,
    "insert into recipes (branch_id, product_id, note) values ($1,$2,'first') returning id", [w.ngo, w.dairy])).id;
  await c.query("insert into recipe_lines (recipe_id, branch_id, material_id, kg_per_tonne) values ($1,$2,$3,700),($1,$2,$4,300)",
    [recipe, w.ngo, maize, soya]);
  return { ...w, ng2, op, op2, ngoStore, gate, millAcct, maize, soya, recipe };
}
type S = Awaited<ReturnType<typeof setup>>;

const lines = (s: S, maizeKg: number, soyaKg: number) =>
  JSON.stringify([{ material_id: s.maize, kg_per_tonne: maizeKg }, { material_id: s.soya, kg_per_tonne: soyaKg }]);

describe("raw material nutrients and prices", () => {
  it("only the owner writes nutrient values; values are checked", async () => {
    await inTx(async (c) => {
      const s = await setup(c);
      await as(c, s.owner.id);
      await c.query("update materials set crude_protein_pct = 44, me_kcal_kg = 2230, lysine_pct = 2.7 where id = $1", [s.soya]);
      expect(await errorOf(c, "update materials set crude_protein_pct = 120 where id = $1", [s.soya])).toMatch(/check constraint/);
      for (const u of [s.op.id, s.ngoStore.id, s.clerk.id]) {
        await as(c, u);
        const r = await c.query("update materials set crude_protein_pct = 1 where id = $1", [s.soya]);
        expect(r.rowCount).toBe(0);                    // row level security: nothing changes
        expect(Number((await one<{ v: string }>(c, "select crude_protein_pct v from materials where id=$1", [s.soya])).v)).toBe(44);
      }
      await asAdmin(c);
      const a = await all(c, "select 1 from audit_log where table_name = 'materials' and row_id = $1 and action = 'update'", [s.soya]);
      expect(a.length).toBe(1);
    });
  });

  it("the price per kg: owner sets it in the mill's currency, mill staff of that branch read it, nobody else", async () => {
    await inTx(async (c) => {
      const s = await setup(c);
      await as(c, s.owner.id);
      await c.query("select set_material_cost($1,$2,4200)", [s.ngo, s.maize]);
      await c.query("select set_material_cost($1,$2,4500)", [s.ngo, s.maize]);        // edit
      await c.query("select set_material_cost($1,$2,9999)", [s.ng2, s.maize]);
      expect(await errorOf(c, "select set_material_cost($1,$2,100)", [s.mog, s.maize])).toMatch(/mill branch/);
      expect(await errorOf(c, "select set_material_cost($1,$2,-1)", [s.ngo, s.maize])).toMatch(/below zero/);
      expect(await errorOf(c, "insert into material_costs (branch_id, material_id, price_per_kg_minor, currency) values ($1,$2,1,'KES')",
        [s.ngo, s.soya])).toMatch(/permission denied/);
      const row = await one<{ price_per_kg_minor: string; currency: string }>(c,
        "select price_per_kg_minor, currency from material_costs where branch_id=$1 and material_id=$2", [s.ngo, s.maize]);
      expect([Number(row.price_per_kg_minor), row.currency]).toEqual([4500, "KES"]);

      for (const u of [s.op.id, s.ngoStore.id, s.millAcct.id]) {
        await as(c, u);
        expect((await all<{ p: string }>(c, "select price_per_kg_minor p from material_costs")).map((r) => Number(r.p)), u).toEqual([4500]);
      }
      for (const u of [s.gate.id, s.clerk.id, s.store.id, s.acctAll.id, s.thrClerk.id]) {
        await as(c, u);
        expect((await c.query("select 1 from material_costs")).rowCount, u).toBe(0);
      }
      await as(c, s.op2.id);
      expect((await all<{ p: string }>(c, "select price_per_kg_minor p from material_costs")).map((r) => Number(r.p))).toEqual([9999]);
      for (const u of [s.op.id, s.ngoStore.id, s.op2.id]) {
        await as(c, u);
        expect(await errorOf(c, "select set_material_cost($1,$2,1)", [s.ngo, s.maize])).toMatch(/not allowed/);
      }
      await as(c, null);
      expect(await errorOf(c, "select 1 from material_costs")).toMatch(/permission denied/);
      await asAdmin(c);
      expect((await all(c, "select 1 from audit_log where table_name = 'material_costs'")).length).toBe(3);
    });
  });
});

describe("recipe limits", () => {
  it("owner sets nutrient and inclusion limits; operators read their own mill's only", async () => {
    await inTx(async (c) => {
      const s = await setup(c);
      const nutrients = JSON.stringify([
        { nutrient: "crude_protein_pct", min: 16, max: 18 }, { nutrient: "fibre_pct", max: 7 }, { nutrient: "fat_pct", min: "", max: "" }]);
      const mats = JSON.stringify([{ material_id: s.soya, min_pct: 5, max_pct: 35 }]);
      for (const u of [s.op.id, s.ngoStore.id, s.op2.id]) {
        await as(c, u);
        expect(await errorOf(c, "select set_recipe_limits($1,$2,$3)", [s.recipe, nutrients, mats])).toMatch(/not allowed/);
      }
      await as(c, s.owner.id);
      await c.query("select set_recipe_limits($1,$2,$3)", [s.recipe, nutrients, mats]);
      await c.query("select set_recipe_limits($1,$2,$3)", [s.recipe, nutrients, mats]);   // replaces, no duplicates
      expect(await errorOf(c, "select set_recipe_limits($1,$2,'[]')", [s.recipe,
        JSON.stringify([{ nutrient: "fibre_pct", min: 9, max: 7 }])])).toMatch(/check constraint/);
      expect(await errorOf(c, "select set_recipe_limits($1,$2,'[]')", [s.recipe,
        JSON.stringify([{ nutrient: "sugar", min: 1 }])])).toMatch(/check constraint/);
      expect(await errorOf(c, "insert into recipe_material_limits (recipe_id, branch_id, material_id, max_pct) values ($1,$2,$3,10)",
        [s.recipe, s.ngo, s.maize])).toMatch(/permission denied/);

      await as(c, s.op.id);
      expect((await c.query("select 1 from recipe_nutrient_limits")).rowCount).toBe(2);
      expect((await c.query("select 1 from recipe_material_limits")).rowCount).toBe(1);
      for (const u of [s.op2.id, s.gate.id, s.clerk.id, s.millAcct.id]) {
        await as(c, u);
        expect((await c.query("select 1 from recipe_nutrient_limits")).rowCount, u).toBe(0);
        expect((await c.query("select 1 from recipe_material_limits")).rowCount, u).toBe(0);
      }
    });
  });
});

describe("draft recipes", () => {
  it("a suggested mix is saved as a draft next version; the recipe in use is not touched", async () => {
    await inTx(async (c) => {
      const s = await setup(c);
      await as(c, s.owner.id);
      await c.query("select set_recipe_limits($1,$2,$3)", [s.recipe,
        JSON.stringify([{ nutrient: "crude_protein_pct", min: 16 }]), JSON.stringify([{ material_id: s.soya, max_pct: 40 }])]);
      for (const u of [s.op2.id, s.ngoStore.id, s.gate.id]) {
        await as(c, u);
        expect(await errorOf(c, "select save_recipe_draft($1,$2)", [s.recipe, lines(s, 650, 350)])).toMatch(/not allowed/);
      }
      await as(c, s.op.id);
      expect(await errorOf(c, "select save_recipe_draft($1,$2)", [s.recipe, lines(s, 650, 300)])).toMatch(/1000 kg/);
      expect(await errorOf(c, "select save_recipe_draft($1,$2)", [s.recipe, lines(s, 1000, 0)])).toMatch(/above 0/);
      expect(await errorOf(c, "select save_recipe_draft($1,'[]')", [s.recipe])).toMatch(/no materials/);
      const d = (await one<{ id: string }>(c, "select save_recipe_draft($1,$2) as id", [s.recipe, lines(s, 650.5, 349.5)])).id;

      await asAdmin(c);
      const rows = await all<{ id: string; version: number; status: string; is_active: boolean }>(c,
        "select id, version, status, is_active from recipes where product_id=$1 order by version", [s.dairy]);
      expect(rows.map((r) => [r.version, r.status, r.is_active])).toEqual([[1, "approved", true], [2, "draft", false]]);
      expect((await all(c, "select 1 from recipe_lines where recipe_id=$1", [s.recipe])).length).toBe(2);
      expect((await one<{ kg: string }>(c, "select kg_per_tonne kg from recipe_lines where recipe_id=$1 and material_id=$2", [s.recipe, s.maize])).kg).toBe("700.00");
      expect((await all(c, "select 1 from recipe_nutrient_limits where recipe_id=$1", [d])).length).toBe(1);
      expect((await all(c, "select 1 from recipe_material_limits where recipe_id=$1", [d])).length).toBe(1);

      // a draft can never be put in use or approved behind approve_recipe's back
      await as(c, s.owner.id);
      expect(await errorOf(c, "update recipes set is_active = true where id=$1", [d])).toMatch(/recipes_draft_not_in_use/);
      expect(await errorOf(c, "update recipes set status = 'approved' where id=$1", [d])).toMatch(/approve recipe/);
      expect(await errorOf(c, "update recipes set status = 'draft' where id=$1", [s.recipe])).toMatch(/approve recipe/);
      expect(await errorOf(c, "insert into recipes (branch_id, product_id, version, status, is_active) values ($1,$2,9,'draft',true)",
        [s.ngo, s.dairy])).toMatch(/recipes_draft_not_in_use/);
    });
  });

  it("a draft recipe cannot be used in a production run until the owner approves it", async () => {
    await inTx(async (c) => {
      const s = await setup(c);
      await as(c, s.op.id);
      const d = (await one<{ id: string }>(c, "select save_recipe_draft($1,$2) as id", [s.recipe, lines(s, 600, 400)])).id;
      expect(await errorOf(c, "select create_batch($1,$2,10,$3)", [s.ngo, s.dairy, d])).toMatch(/draft/);
      expect(await errorOf(c, "insert into batches (branch_id, product_id, recipe_id, bags_out) values ($1,$2,$3,5)",
        [s.ngo, s.dairy, d])).toMatch(/draft/);
      // an existing draft batch cannot be switched to the draft recipe either
      const b = (await one<{ id: string }>(c, "select create_batch($1,$2,10,$3) as id", [s.ngo, s.dairy, s.recipe])).id;
      expect(await errorOf(c, "update batches set recipe_id=$2 where id=$1", [b, d])).toMatch(/draft/);
      // even the database owner (bypassing RLS) cannot
      await asAdmin(c);
      expect(await errorOf(c, "update batches set recipe_id=$2 where id=$1", [b, d])).toMatch(/draft/);

      await as(c, s.op.id);
      expect(await errorOf(c, "select approve_recipe($1)", [d])).toMatch(/not allowed/);
      await as(c, s.owner.id);
      await c.query("select approve_recipe($1)", [d]);
      await c.query("select approve_recipe($1)", [d]);                                 // twice is fine
      await asAdmin(c);
      const rows = await all<{ version: number; status: string; is_active: boolean; approved_by: string | null }>(c,
        "select version, status, is_active, approved_by from recipes where product_id=$1 order by version", [s.dairy]);
      expect(rows.map((r) => [r.version, r.status, r.is_active])).toEqual([[1, "approved", false], [2, "approved", true]]);
      expect(rows[1].approved_by).toBe(s.owner.id);
      expect((await all(c, "select 1 from audit_log where table_name='recipes' and row_id=$1 and action='update'", [d])).length).toBeGreaterThan(0);
      await as(c, s.op.id);
      const b2 = (await one<{ id: string }>(c, "select create_batch($1,$2,10,$3) as id", [s.ngo, s.dairy, d])).id;
      expect((await all(c, "select 1 from batch_inputs where batch_id=$1", [b2])).length).toBe(2);
    });
  });
});
