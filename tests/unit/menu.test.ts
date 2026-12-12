import { describe, expect, it } from "vitest";
import { menuFor } from "@/lib/menu";
import type { Me } from "@/lib/session";

const me = (role: string, permissions: string[] = []) =>
  ({ role, permissions, branch: { kind: "sales", hr_enabled: true } } as unknown as Me);
const hrefs = (m: Me) => menuFor(m).map((x) => x.href);

describe("menu", () => {
  it("has no duplicate entries and offers quotes and invoices to sellers", () => {
    const clerk = hrefs(me("sales_clerk"));
    expect(new Set(clerk).size).toBe(clerk.length);
    expect(clerk).toEqual(expect.arrayContaining(["/inbox", "/counter", "/orders", "/quotes", "/money?tab=invoices"]));
    // payments are a tab on the money page, import and count are buttons on their parent pages
    expect(clerk).not.toContain("/money?tab=payments");
    expect(hrefs(me("storekeeper"))).not.toContain("/import");
    expect(hrefs(me("storekeeper"))).not.toContain("/stock/count");
  });

  it("an accountant ticked for payments only still reaches payments", () => {
    expect(hrefs(me("accountant", ["payments"]))).toEqual(["/money?tab=payments"]);
  });
});
