import { afterEach, describe, expect, it, vi } from "vitest";
import { buildMorning, cronAllowed, dayBefore, dayLabel, emailConfig, morningHtml, morningText, shareLink, type MorningData } from "@/lib/morning";

vi.mock("server-only", () => ({}));
const admin = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: () => admin() }));

const mog = (over: Partial<MorningData> = {}): MorningData => ({
  branch: { id: "b1", code: "MOG", name: "Mogadishu", currency: "USD" },
  day: "2026-12-11",
  sales: { count: 3, total_minor: 755000, bags: 302, top: [
    { name: "Dairy Meal 70kg", bags: 200, total_minor: 500000 }, { name: "Layers Mash 50kg", bags: 102, total_minor: 255000 },
  ] },
  money_in_minor: 400000, expenses_minor: 15050,
  owing: { total_minor: 900000, overdue_minor: 120000, customers: [
    { name: "Hodan <Farm>", phone: "+252615550002", balance_minor: 600000, overdue_minor: 120000 },
    { name: "Ali", phone: null, balance_minor: 300000, overdue_minor: 0 },
  ] },
  low_stock: [{ name: "Layers Mash 50kg", bags: 4, reorder_level_bags: 10 }],
  orders: { open: 5, late_days: 2, late_count: 2, late: [{ number: "ORD-MOG-2026-0007", status: "confirmed", customer: "Ali", days: 3 }] },
  inbox: { new_that_day: 4, unread: 2 },
  ...over,
});

describe("morning report summary", () => {
  it("dates: the day before, also across month and year ends", () => {
    expect(dayBefore("2026-12-12")).toBe("2026-12-11");
    expect(dayBefore("2026-03-01")).toBe("2026-02-28");
    expect(dayBefore("2027-01-01")).toBe("2026-12-31");
    expect(dayLabel("2026-12-11")).toMatch(/^Friday,? 11 December 2026$/);
  });

  it("cleans numbers (bigint arrives as text), adds net and alerts", () => {
    const raw = mog({ money_in_minor: "400000" as unknown as number });
    const m = buildMorning("2026-12-11", [raw]);
    const b = m.branches[0];
    expect(b.money_in_minor).toBe(400000);
    expect(b.net_minor).toBe(400000 - 15050);
    expect(b.quiet).toBe(false);
    expect(b.alerts).toEqual([
      "2 orders not dispatched after 2 days or more", "$1,200.00 overdue", "1 product low in stock", "2 unread in the inbox",
    ]);
  });

  it("a quiet day with sections the reader may not see (accountant)", () => {
    const m = buildMorning("2026-12-11", [mog({
      sales: { count: 0, total_minor: 0, bags: 0, top: [] }, money_in_minor: 0, expenses_minor: 0,
      owing: null, low_stock: null, orders: null, inbox: null,
    })]);
    expect(m.branches[0].quiet).toBe(true);
    expect(m.branches[0].alerts).toEqual([]);
    const text = morningText(m);
    expect(text).toContain("Sales: none");
    expect(text).not.toMatch(/Owed|Low stock|Orders|Inbox/);
  });

  it("WhatsApp text: per branch sales, top 5, money, owing with overdue, low stock, late orders, inbox", () => {
    const text = morningText(buildMorning("2026-12-11", [mog(), mog({ branch: { id: "b2", code: "NBO", name: "Nairobi", currency: "KES" }, owing: null })]),
      "https://app.test/morning?d=2026-12-11");
    expect(text).toContain("*Mogadishu* (USD)");
    expect(text).toContain("Sales: 3 invoices, 302 bags, $7,550.00");
    expect(text).toContain("Top: Dairy Meal 70kg 200 bags $5,000.00; Layers Mash 50kg 102 bags $2,550.00");
    expect(text).toContain("Money in: $4,000.00 · Expenses: $150.50");
    expect(text).toContain("Owed: $9,000.00 ($1,200.00 overdue)");
    expect(text).toContain("  1. Hodan <Farm> $6,000.00, overdue $1,200.00");
    expect(text).toContain("Low stock: Layers Mash 50kg (4 of 10)");
    expect(text).toContain("Orders not dispatched: 5, 2 late (2+ days)");
    expect(text).toContain("  ORD-MOG-2026-0007 Ali, 3 days");
    expect(text).toContain("Inbox: 4 new that day, 2 unread now");
    expect(text).toContain("*Nairobi* (KES)");
    expect(text).toContain("KES 7,550.00");
    expect(text.endsWith("https://app.test/morning?d=2026-12-11")).toBe(true);
    expect(shareLink(text)).toMatch(/^https:\/\/wa\.me\/\?text=\*Henix%20morning/);
  });

  it("keeps at most 5 top products and 5 customers", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ name: `P${i}`, bags: 1, total_minor: 100 }));
    const cust = Array.from({ length: 8 }, (_, i) => ({ name: `C${i}`, phone: null, balance_minor: 100, overdue_minor: 0 }));
    const b = buildMorning("2026-12-11", [mog({ sales: { count: 1, total_minor: 1, bags: 8, top: many }, owing: { total_minor: 800, overdue_minor: 0, customers: cust } })]).branches[0];
    expect(b.sales.top).toHaveLength(5);
    expect(b.owing?.customers).toHaveLength(5);
  });

  it("email HTML escapes names typed by people", () => {
    const html = morningHtml(buildMorning("2026-12-11", [mog()]), "https://app.test/morning?d=2026-12-11&x=\"1\"");
    expect(html).toContain("Hodan &lt;Farm&gt;");
    expect(html).not.toContain("<Farm>");
    expect(html).toContain('href="https://app.test/morning?d=2026-12-11&amp;x=&quot;1&quot;"');
  });
});

describe("morning cron: guard and email switch", () => {
  afterEach(() => { vi.unstubAllEnvs(); admin.mockReset(); });

  it("cronAllowed needs the exact bearer secret, and a secret at all", () => {
    expect(cronAllowed("Bearer s3cret", "s3cret")).toBe(true);
    expect(cronAllowed("Bearer wrong!", "s3cret")).toBe(false);
    expect(cronAllowed("s3cret", "s3cret")).toBe(false);
    expect(cronAllowed(null, "s3cret")).toBe(false);
    expect(cronAllowed("Bearer ", "")).toBe(false);
    expect(cronAllowed("Bearer undefined", undefined)).toBe(false);
  });

  it("emailConfig is on only with a key and a valid address", () => {
    expect(emailConfig({})).toBeNull();
    expect(emailConfig({ RESEND_API_KEY: "re_x" })).toBeNull();
    expect(emailConfig({ RESEND_API_KEY: "re_x", MORNING_REPORT_TO: "not-an-email" })).toBeNull();
    expect(emailConfig({ MORNING_REPORT_TO: "owner@henix.test" })).toBeNull();
    expect(emailConfig({ RESEND_API_KEY: "re_x", MORNING_REPORT_TO: "owner@henix.test, acc@henix.test", MORNING_REPORT_FROM: "Henix <r@henix.test>" }))
      .toEqual({ key: "re_x", to: ["owner@henix.test", "acc@henix.test"], from: "Henix <r@henix.test>" });
  });

  const call = async (auth?: string) => {
    const { GET } = await import("@/app/api/cron/morning/route");
    const { NextRequest } = await import("next/server");
    return GET(new NextRequest("http://localhost/api/cron/morning", { headers: auth ? { authorization: auth } : {} }));
  };

  it("the route refuses without the secret, or with no CRON_SECRET set, and never touches the database", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await call("Bearer ")).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "s3cret");
    expect((await call()).status).toBe(401);
    expect((await call("Bearer nope")).status).toBe(401);
    expect(admin).not.toHaveBeenCalled();
  });

  it("with the secret but email off it does nothing and says so", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    vi.stubEnv("RESEND_API_KEY", "");
    vi.stubEnv("MORNING_REPORT_TO", "");
    const res = await call("Bearer s3cret");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, email: "off" });
    expect(admin).not.toHaveBeenCalled();
  });

  it("with email on it reads each branch with the service function and posts to Resend", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("MORNING_REPORT_TO", "owner@henix.test");
    const rpc = vi.fn(async () => ({ data: mog(), error: null }));
    admin.mockReturnValue({
      from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: [{ id: "b1" }], error: null }) }) }) }),
      rpc,
    });
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const res = await call("Bearer s3cret");
      expect(await res.json()).toMatchObject({ ok: true, email: "sent", branches: 1 });
      expect(rpc).toHaveBeenCalledWith("morning_report_service", expect.objectContaining({ p_branch: "b1" }));
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe("https://api.resend.com/emails");
      expect((init.headers as Record<string, string>).Authorization).toBe("Bearer re_test");
      const body = JSON.parse(String(init.body));
      expect(body.to).toEqual(["owner@henix.test"]);
      expect(body.text).toContain("Mogadishu (USD)");
      expect(body.html).toContain("Hodan &lt;Farm&gt;");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
