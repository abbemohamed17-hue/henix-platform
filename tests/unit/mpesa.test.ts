import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { amountToMinor, billRefKind, kenyaPhoneKey, mpesaConfig, parseC2B, SAFARICOM_IPS, transTimeToIso } from "@/lib/mpesa";

vi.mock("server-only", () => ({}));
const rpc = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: () => ({ rpc }) }));

// The confirmation body from the Daraja C2B docs (v2: MSISDN masked), plus a field Safaricom may add later.
const DOC_BODY = {
  TransactionType: "Pay Bill", TransID: "RKTQDM7W6S", TransTime: "20191122063845", TransAmount: "10",
  BusinessShortCode: "600638", BillRefNumber: "invoice008", InvoiceNumber: "", OrgAccountBalance: "49197.00",
  ThirdPartyTransID: "", MSISDN: "25470****149", FirstName: "John", MiddleName: "", LastName: "", SomethingNew: { x: 1 },
};
const SECRET = "s3cret-s3cret-s3cret-s3cret";

describe("parsing the C2B callback", () => {
  it("reads the documented body and ignores unknown fields", () => {
    const r = parseC2B(DOC_BODY);
    expect(r).toEqual({ ok: true, tx: {
      trans_id: "RKTQDM7W6S", trans_type: "Pay Bill", amount_minor: 1000, short_code: "600638", bill_ref: "invoice008",
      msisdn: "25470****149", first_name: "John", trans_time: "2019-11-22T06:38:45+03:00",
    } });
  });
  it("needs a transaction id and a real amount", () => {
    expect(parseC2B({ ...DOC_BODY, TransID: "" }).ok).toBe(false);
    expect(parseC2B({ ...DOC_BODY, TransID: "x'; drop" }).ok).toBe(false);
    expect(parseC2B({ ...DOC_BODY, TransAmount: "-5" }).ok).toBe(false);
    expect(parseC2B({ ...DOC_BODY, TransAmount: "1.005" }).ok).toBe(false);
    expect(parseC2B(null).ok).toBe(false);
    expect(parseC2B([1]).ok).toBe(false);
  });
  it("turns amounts into minor units exactly, never through floats", () => {
    expect(amountToMinor("1500.00")).toBe(150000);
    expect(amountToMinor("0.1")).toBe(10);
    expect(amountToMinor(2499.5)).toBe(249950);
    expect(amountToMinor("0")).toBeNull();
    expect(amountToMinor("10000001")).toBeNull();
    expect(amountToMinor("1e3")).toBeNull();
  });
  it("reads Kenya time and refuses impossible dates", () => {
    expect(transTimeToIso("20261231235959")).toBe("2026-12-31T23:59:59+03:00");
    expect(transTimeToIso("20260230120000")).toBeNull();
    expect(transTimeToIso("2026-12-31")).toBeNull();
    expect(parseC2B({ ...DOC_BODY, TransTime: "bad" })).toMatchObject({ ok: true, tx: { trans_time: null } });
  });
});

describe("matching rules (mirror the SQL)", () => {
  it("knows invoice numbers and Kenyan phones", () => {
    expect(billRefKind("inv-ngo-2026-0012")).toEqual({ kind: "invoice", key: "INVNGO20260012" });
    expect(billRefKind("INV NGO 2026 0012")).toEqual({ kind: "invoice", key: "INVNGO20260012" });
    expect(billRefKind("0712 345 678")).toEqual({ kind: "phone", key: "712345678" });
    expect(billRefKind("254112345678")).toEqual({ kind: "phone", key: "112345678" });
    expect(billRefKind("+254 712-345-678")).toEqual({ kind: "phone", key: "712345678" });
    expect(billRefKind("John")).toEqual({ kind: "none" });
    expect(billRefKind("0612345678")).toEqual({ kind: "none" }); // not a Kenyan mobile
    expect(billRefKind("")).toEqual({ kind: "none" });
    expect(billRefKind(null)).toEqual({ kind: "none" });
  });
  it("finds the same customer however the phone was stored", () => {
    for (const p of ["0712345678", "+254712345678", "254 712 345 678", "+252712345678"]) expect(kenyaPhoneKey(p)).toBe("712345678");
    expect(kenyaPhoneKey("12345")).toBeNull();
    expect(kenyaPhoneKey(null)).toBeNull();
  });
});

describe("switch and settings", () => {
  it("is off unless MPESA_ENABLED=1 and a long secret is set", () => {
    expect(mpesaConfig({})).toBeNull();
    expect(mpesaConfig({ MPESA_ENABLED: "1" })).toBeNull();
    expect(mpesaConfig({ MPESA_ENABLED: "1", MPESA_WEBHOOK_SECRET: "short" })).toBeNull();
    expect(mpesaConfig({ MPESA_ENABLED: "0", MPESA_WEBHOOK_SECRET: SECRET })).toBeNull();
    expect(mpesaConfig({ MPESA_ENABLED: "1", MPESA_WEBHOOK_SECRET: SECRET })).toEqual({ secret: SECRET, branchCode: "NGO", allowedIps: null });
    expect(mpesaConfig({ MPESA_ENABLED: "1", MPESA_WEBHOOK_SECRET: SECRET, MPESA_ALLOWED_IPS: "safaricom", MPESA_BRANCH_CODE: "nbo" }))
      .toEqual({ secret: SECRET, branchCode: "NBO", allowedIps: SAFARICOM_IPS });
  });
});

describe("webhook routes", () => {
  const env = { ...process.env };
  beforeEach(() => { rpc.mockReset(); rpc.mockResolvedValue({ data: { stored: true, status: "matched" }, error: null }); });
  afterEach(() => { process.env = { ...env }; });
  const on = () => { process.env.MPESA_ENABLED = "1"; process.env.MPESA_WEBHOOK_SECRET = SECRET; };
  const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
    new NextRequest(url, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "application/json", ...headers } });
  const confirm = async () => (await import("@/app/api/paybill/[key]/confirmation/route")).POST;
  const validate = async () => (await import("@/app/api/paybill/[key]/validation/route")).POST;
  const params = (key: string) => ({ params: Promise.resolve({ key }) });

  it("is closed while off, and with a wrong secret", async () => {
    const POST = await confirm();
    expect((await POST(post("http://x/api/paybill/k/confirmation", DOC_BODY), params(SECRET))).status).toBe(404);
    on();
    expect((await POST(post("http://x/api/paybill/k/confirmation", DOC_BODY), params("wrong"))).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("stores a confirmation and answers in Daraja's format", async () => {
    on();
    const res = await (await confirm())(post("http://x", DOC_BODY), params(SECRET));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ResultCode: 0, ResultDesc: "Success" });
    expect(rpc).toHaveBeenCalledWith("mpesa_receive", expect.objectContaining({
      p_branch_code: "NGO", p_raw: DOC_BODY, p_tx: expect.objectContaining({ trans_id: "RKTQDM7W6S", amount_minor: 1000 }),
    }));
  });
  it("asks Safaricom to retry when storing fails, and refuses bad bodies", async () => {
    on();
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    const POST = await confirm();
    expect((await POST(post("http://x", DOC_BODY), params(SECRET))).status).toBe(500);
    expect((await POST(post("http://x", "not json"), params(SECRET))).status).toBe(400);
    expect((await POST(post("http://x", { TransID: "ABC123" }), params(SECRET))).status).toBe(400);
  });
  it("validation accepts a good payment without storing, rejects a bad amount", async () => {
    on();
    const POST = await validate();
    expect(await (await POST(post("http://x", DOC_BODY), params(SECRET))).json()).toEqual({ ResultCode: "0", ResultDesc: "Accepted" });
    expect(await (await POST(post("http://x", { ...DOC_BODY, TransAmount: "abc" }), params(SECRET))).json()).toEqual({ ResultCode: "C2B00013", ResultDesc: "Rejected" });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("the /api/mpesa routes take the secret as a header, and the IP list is checked", async () => {
    on();
    process.env.MPESA_ALLOWED_IPS = "196.201.214.200";
    const { POST } = await import("@/app/api/mpesa/confirmation/route");
    expect((await POST(post("http://x/api/mpesa/confirmation", DOC_BODY, { "x-henix-key": SECRET, "x-forwarded-for": "1.2.3.4" }))).status).toBe(403);
    expect((await POST(post("http://x/api/mpesa/confirmation", DOC_BODY, { "x-henix-key": SECRET, "x-forwarded-for": "196.201.214.200, 10.0.0.1" }))).status).toBe(200);
    expect((await POST(post("http://x/api/mpesa/confirmation", DOC_BODY, { "x-forwarded-for": "196.201.214.200" }))).status).toBe(401);
  });
});
