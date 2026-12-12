import { afterAll, describe, expect, it } from "vitest";
import { Client } from "pg";

const url = process.env.TEST_DATABASE_URL!;

describe("dates follow East Africa Time", () => {
  const c = new Client({ connectionString: url });
  afterAll(() => c.end());

  it("a new connection uses Africa/Nairobi, so 01:30 local is today, not yesterday", async () => {
    await c.connect();
    const tz = (await c.query("show timezone")).rows[0].TimeZone;
    expect(tz).toBe("Africa/Nairobi");
    // 2026-12-10 22:30 UTC = 2026-12-11 01:30 EAT
    const d = (await c.query("select ('2026-12-10 22:30:00+00'::timestamptz)::date::text as d")).rows[0].d;
    expect(d).toBe("2026-12-11");
  });
});
