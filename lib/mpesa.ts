// M-Pesa Paybill through Safaricom Daraja C2B (Customer to Business). Pure helpers: no I/O here.
//
// Sources (checked 2026-12):
// * Daraja C2B Register URL: POST {base}/mpesa/c2b/v2/registerurl with
//   { ShortCode, ResponseType: "Completed" | "Cancelled", ConfirmationURL, ValidationURL }.
//   v2 sends the payer's phone masked (2547*****126); v1 sends a SHA-256 hash. Production URLs must be
//   HTTPS and must NOT contain words like "M-PESA", "Safaricom", "exe", "exec", "cmd", "SQL", "query";
//   production registration is one time (change = delete + register again via Safaricom support).
//   Daraja portal https://developer.safaricom.co.ke (APIs > Customer To Business Register URL); doc text mirror:
//   https://glama.ai/mcp/servers/@JacksCodeVault/mpesa-daraja-mcp/blob/e875f3b350a0119c928c623c4e0cdd8999a5d329/daraja_docs_v3/docs/CustomerToBusinessRegisterURL.md
//   v1 hashed vs v2 masked MSISDN: https://pesafy-package.vercel.app/api/c2b
// * Validation / confirmation body (same shape): TransactionType, TransID, TransTime (yyyyMMddHHmmss,
//   Kenya time), TransAmount ("10" or "1500.00"), BusinessShortCode, BillRefNumber (the "account
//   number" the customer typed), InvoiceNumber, OrgAccountBalance, ThirdPartyTransID, MSISDN (masked),
//   FirstName, MiddleName, LastName (may be empty).
// * Answers Safaricom expects: validation {"ResultCode":"0","ResultDesc":"Accepted"} or a reject code
//   (C2B00011 invalid MSISDN, C2B00012 invalid account number, C2B00013 invalid amount, C2B00014 KYC,
//   C2B00015 shortcode, C2B00016 other); confirmation {"ResultCode":0,"ResultDesc":"Success"}. An empty
//   200 makes Safaricom retry. Validation is only called if Safaricom turned "external validation" on.
// * OAuth: GET {base}/oauth/v1/generate?grant_type=client_credentials with Basic consumer key:secret.
//   Sandbox base https://sandbox.safaricom.co.ke, production https://api.safaricom.co.ke.

export type C2BTransaction = {
  trans_id: string;
  trans_type: string | null;
  amount_minor: number;
  short_code: string | null;
  bill_ref: string | null;
  msisdn: string | null;
  first_name: string | null;
  trans_time: string | null; // ISO with +03:00
};

const str = (v: unknown, max: number): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
};

/** "1500.00" / "10" / 10 -> 150000 / 1000 minor units. Null for anything not a positive amount with at most 2 decimals. */
export function amountToMinor(v: unknown): number | null {
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : "";
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const minor = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return minor > 0 && minor <= 1_000_000_000 ? minor : null;
}

/** "20191122063845" (Kenya time) -> "2019-11-22T06:38:45+03:00". Null if it is not a real date and time. */
export function transTimeToIso(v: unknown): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(String(v ?? "").trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m.map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) return null;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+03:00`;
}

/**
 * Read a C2B validation/confirmation body. Unknown fields are ignored (Safaricom adds fields over time);
 * only TransID and TransAmount are required.
 */
export function parseC2B(body: unknown): { ok: true; tx: C2BTransaction } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "body is not an object" };
  const b = body as Record<string, unknown>;
  const transId = str(b.TransID, 40)?.toUpperCase() ?? "";
  if (!/^[A-Z0-9]{6,20}$/.test(transId)) return { ok: false, error: "TransID missing or not valid" };
  const amount = amountToMinor(b.TransAmount);
  if (amount === null) return { ok: false, error: "TransAmount missing or not valid" };
  return {
    ok: true,
    tx: {
      trans_id: transId,
      trans_type: str(b.TransactionType, 40),
      amount_minor: amount,
      short_code: str(b.BusinessShortCode, 20),
      bill_ref: str(b.BillRefNumber, 100),
      msisdn: str(b.MSISDN, 80),
      first_name: str(b.FirstName, 60),
      trans_time: transTimeToIso(b.TransTime),
    },
  };
}

/** Last 9 digits of a Kenyan mobile (7XXXXXXXX / 1XXXXXXXX), or null. Mirrors public.ke_phone_key(). */
export function kenyaPhoneKey(p: string | null | undefined): string | null {
  const d = (p ?? "").replace(/\D/g, "");
  if (d.length < 9 || d.length > 13) return null;
  const k = d.slice(-9);
  return /^[17]\d{8}$/.test(k) ? k : null;
}

/**
 * What the account number looks like. Mirrors the order in public._mpesa_auto_match():
 * an invoice number (starts with INV once spaces and dashes are dropped), else a Kenyan phone
 * (digits only), else nothing we can match.
 */
export function billRefKind(ref: string | null | undefined):
  { kind: "invoice"; key: string } | { kind: "phone"; key: string } | { kind: "none" } {
  const r = (ref ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if (!r) return { kind: "none" };
  if (r.startsWith("INV")) return { kind: "invoice", key: r };
  const k = /^\d+$/.test(r) ? kenyaPhoneKey(r) : null;
  return k ? { kind: "phone", key: k } : { kind: "none" };
}

export const ACCEPT = { ResultCode: "0", ResultDesc: "Accepted" } as const;
export const REJECT_AMOUNT = { ResultCode: "C2B00013", ResultDesc: "Rejected" } as const;
export const CONFIRMED = { ResultCode: 0, ResultDesc: "Success" } as const;

/**
 * Callback addresses Safaricom has given integrators for whitelisting. Confirm the current list with
 * Safaricom at go-live before relying on it. Use with MPESA_ALLOWED_IPS="safaricom".
 */
export const SAFARICOM_IPS = [
  "196.201.214.200", "196.201.214.206", "196.201.213.114", "196.201.214.207", "196.201.214.208", "196.201.213.44",
  "196.201.212.127", "196.201.212.138", "196.201.212.129", "196.201.212.136", "196.201.212.74", "196.201.212.69",
];

export type MpesaConfig = { secret: string; branchCode: string; allowedIps: string[] | null };

/**
 * On only with MPESA_ENABLED=1 and MPESA_WEBHOOK_SECRET (at least 24 characters).
 * MPESA_BRANCH_CODE = the Henix branch that owns the Paybill (default NGO, the KES branch).
 * MPESA_ALLOWED_IPS = optional comma list of caller IPs, or "safaricom" for the published list.
 */
export function mpesaConfig(env: Record<string, string | undefined>): MpesaConfig | null {
  if ((env.MPESA_ENABLED ?? "").trim() !== "1") return null;
  const secret = (env.MPESA_WEBHOOK_SECRET ?? "").trim();
  if (secret.length < 24) return null;
  const branchCode = ((env.MPESA_BRANCH_CODE ?? "").trim() || "NGO").toUpperCase();
  const ips = (env.MPESA_ALLOWED_IPS ?? "").trim();
  const allowedIps = !ips ? null : ips.toLowerCase() === "safaricom" ? SAFARICOM_IPS
    : ips.split(",").map((s) => s.trim()).filter(Boolean);
  return { secret, branchCode, allowedIps };
}

/** First address of x-forwarded-for (Vercel puts the caller first). */
export function callerIp(forwardedFor: string | null, realIp: string | null): string {
  return (forwardedFor ?? "").split(",")[0].trim() || (realIp ?? "").trim();
}
