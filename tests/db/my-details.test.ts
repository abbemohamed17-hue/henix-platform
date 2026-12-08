import { describe, expect, it } from "vitest";
import { as, asAdmin, inTx, one } from "./helpers";
import { makeWorld } from "./world";

describe("update_my_details: own name and title only", () => {
  it("a clerk changes their own name and title, nothing else", () => inTx(async (c) => {
    const w = await makeWorld(c);
    await as(c, w.clerk.id);
    await c.query("select update_my_details($1, $2)", ["  Faadumo A.  ", "Head of sales"]);
    await asAdmin(c);
    const p = await one<{ full_name: string; role: string }>(c, "select full_name, role from profiles where id = $1", [w.clerk.id]);
    const s = await one<{ full_name: string; title: string }>(c, "select full_name, title from staff where id = $1", [w.clerk.staffId]);
    expect(p).toEqual({ full_name: "Faadumo A.", role: "sales_clerk" });
    expect(s).toEqual({ full_name: "Faadumo A.", title: "Head of sales" });
    const other = await one<{ full_name: string }>(c, "select full_name from profiles where id = $1", [w.clerk2.id]);
    expect(other.full_name).toBe("Clerk Two");
  }));

  it("an empty name, a switched-off login and an anonymous caller are refused", () => inTx(async (c) => {
    const w = await makeWorld(c);
    await as(c, w.clerk.id);
    await c.query("savepoint a");
    await expect(c.query("select update_my_details('  ', 'x')")).rejects.toThrow(/name required/);
    await c.query("rollback to savepoint a");
    await as(c, w.inactive.id);
    await expect(c.query("select update_my_details('New', 'x')")).rejects.toThrow(/not allowed|permission/);
    await c.query("rollback to savepoint a");
    await as(c, null);
    await expect(c.query("select update_my_details('New', 'x')")).rejects.toThrow(/permission denied/);
  }));
});
