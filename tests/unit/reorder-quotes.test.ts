import { describe, expect, it } from "vitest";
import { quoteFollowUpDue, todaysMessages, type CrmRow } from "@/lib/crm";
import { againLines, type ShopProduct } from "@/lib/reorder";

const p = (id: string, stock: ShopProduct["stock"] = "in", price = 2500): ShopProduct =>
  ({ id, name: `Feed ${id}`, bag_size_kg: 50, price_minor: price, currency: "USD", stock });

describe("order again", () => {
  it("copies the last order's bags at today's price and drops sold-out or removed products", () => {
    const r = againLines({ number: "ORD-1", ordered_at: "2026-12-01", lines: [
      { product_id: "a", bags: 5 }, { product_id: "b", bags: 2 }, { product_id: "gone", bags: 3 }, { product_id: "c", bags: 0 },
    ] }, [p("a", "in", 2600), p("b", "out"), p("c")]);
    expect(r.lines.map((l) => [l.product.id, l.bags])).toEqual([["a", 5]]);
    expect(r.gone).toEqual(["Feed b", "A product we no longer sell"]);
    expect(r.total).toBe(13000);
    expect(r.currency).toBe("USD");
  });
  it("no last order: nothing to order again; bags are capped", () => {
    expect(againLines(null, [p("a")]).lines).toEqual([]);
    expect(againLines({ number: "x", ordered_at: "", lines: [{ product_id: "a", bags: 99999 }] }, [p("a")]).lines[0].bags).toBe(5000);
  });
});

describe("quote follow-up", () => {
  const today = "2026-12-12";
  it("is due 3 days after the quote was made, while open and valid", () => {
    expect(quoteFollowUpDue({ status: "open", issued_on: "2026-12-09", valid_until: "2026-12-20" }, today)).toBe(true);
    expect(quoteFollowUpDue({ status: "open", issued_on: "2026-12-10", valid_until: "2026-12-20" }, today)).toBe(false);
    expect(quoteFollowUpDue({ status: "converted", issued_on: "2026-12-01", valid_until: "2026-12-20" }, today)).toBe(false);
    expect(quoteFollowUpDue({ status: "open", issued_on: "2026-12-01", valid_until: "2026-12-11" }, today)).toBe(false);
  });
  it("puts the quote on today's CRM list with opened / not opened", () => {
    const r = { customer_id: "c1", name: "Farm", currency: "USD", stage: "ready", orders_count: 0, open_orders: 0,
      overdue_minor: 0, open_minor: 0, last_contact_at: null, next_follow_up_on: null, created_at: "2026-11-01T00:00:00Z",
      stage_changed_at: "2026-12-11T00:00:00Z" } as unknown as CrmRow;
    const q = todaysMessages([r], [{ customer_id: "c1", number: "QUO-1", valid_until: "2026-12-30", issued_on: "2026-12-08", opened: false }], today);
    expect(q).toHaveLength(1);
    expect(q[0].key).toBe("quote");
    expect(q[0].why).toMatch(/QUO-1 sent 4 days ago, not opened/);
    expect(todaysMessages([r], [{ customer_id: "c1", number: "QUO-1", valid_until: "2026-12-30", issued_on: "2026-12-11" }], today)).toHaveLength(0);
  });
});
