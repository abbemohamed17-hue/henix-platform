import { describe, expect, it } from "vitest";
import { callList, callReasons, messagesFor, todaysMessages, waText, type CrmRow } from "@/lib/crm";

const base: CrmRow = {
  customer_id: "c1", branch_id: "b", name: "Hodan Farm", phone: "+252611", location: null, currency: "USD",
  credit_limit_minor: null, whatsapp_confirmed_at: null, orders_count: 3, first_order_at: "2026-11-01", last_order_at: "2026-11-21",
  open_orders: 0, bags_total: 60, bags_90d: 60, usual_bags: 20, usual_gap_days: 10, next_order_due_on: "2026-12-01",
  days_since_last_order: 21, open_minor: 0, overdue_minor: 0, oldest_due_on: null, last_contact_at: null,
  next_follow_up_on: null, created_at: "2026-10-01T00:00:00Z",
  company: null, email: null, contact_person: null, stage: "customer", source: null, assigned_staff_id: null,
  assigned_name: null, lost_reason: null, stage_changed_at: "2026-10-01T00:00:00Z",
};
const today = "2026-12-12";

describe("CRM call list", () => {
  it("a customer past their usual reorder day is on the list", () => {
    expect(callReasons(base, today).map((r) => r.kind)).toEqual(["reorder"]);
  });
  it("an open order or a later follow-up takes them off", () => {
    expect(callReasons({ ...base, open_orders: 1 }, today)).toEqual([]);
    expect(callReasons({ ...base, next_follow_up_on: "2026-12-15" }, today)).toEqual([]);
  });
  it("a due follow-up comes first, then overdue money", () => {
    const r = callReasons({ ...base, next_follow_up_on: "2026-12-10", overdue_minor: 5000, oldest_due_on: "2026-12-01" }, today);
    expect(r.map((x) => x.kind)).toEqual(["follow_up", "reorder", "overdue"]);
    expect(r[0].text).toBe("Follow-up was due 2 days ago");
  });
  it("offers the ready messages that fit, the chosen one first", () => {
    const keys = messagesFor({ ...base, open_minor: 900 }, "Mogadishu", "payment").map((m) => m.key);
    expect(keys[0]).toBe("payment");
    expect(keys).toContain("reorder");
    expect(keys).not.toContain("welcome");
    const fresh = messagesFor({ ...base, orders_count: 0 }, "Mogadishu").map((m) => m.key);
    expect(fresh).toContain("welcome");
    expect(fresh).not.toContain("payment");
    expect(messagesFor(base, "Mogadishu")[0].text).toContain("Hodan Farm");
  });
  it("new customers without orders show after a week", () => {
    const fresh = { ...base, orders_count: 0, last_order_at: null, next_order_due_on: null, usual_gap_days: null, days_since_last_order: null };
    expect(callReasons({ ...fresh, created_at: "2026-12-10T00:00:00Z" }, today)).toEqual([]);
    expect(callReasons(fresh, today).map((x) => x.kind)).toEqual(["first_order"]);
  });
  it("sorts the most urgent first and fills WhatsApp texts", () => {
    const list = callList([base, { ...base, customer_id: "c2", next_follow_up_on: today }, { ...base, customer_id: "c3", open_orders: 2 }], today);
    expect(list.map((x) => x.r.customer_id)).toEqual(["c2", "c1"]);
    expect(waText.reorder(base, "Mogadishu")).toContain("about 20 bags");
    expect(waText.payment({ ...base, overdue_minor: 4200 }, "Mogadishu")).toContain("42");
  });
  it("prepares today's messages, one per customer, and skips customers contacted lately", () => {
    const q = todaysMessages([
      base,
      { ...base, customer_id: "pay", overdue_minor: 500, open_minor: 500 },
      { ...base, customer_id: "recent", overdue_minor: 500, open_minor: 500, last_contact_at: "2026-12-11T10:00:00Z" },
      { ...base, customer_id: "follow", last_contact_at: "2026-12-11T10:00:00Z", next_follow_up_on: today },
      { ...base, customer_id: "lead", orders_count: 0, stage: "lead", next_order_due_on: null, created_at: "2026-12-10T00:00:00Z" },
      { ...base, customer_id: "lost", stage: "lost" },
      { ...base, customer_id: "quote", next_order_due_on: "2026-12-30" },
    ], [{ customer_id: "quote", number: "QUO-1", valid_until: "2026-12-13" }], today);
    expect(q.map((x) => [x.r.customer_id, x.key])).toEqual([
      ["follow", "follow_up"], ["pay", "payment"], ["quote", "quote"], ["c1", "reorder"], ["lead", "welcome"],
    ]);
  });
});
