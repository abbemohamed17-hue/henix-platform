// What a queued sale or payment carries, and the check the server makes before it goes to the
// database. Pure: shared by the phone (building it) and /api/offline/send (checking it).
// Money in minor units (integers), bags as integers. The database checks everything again.

import { isKey } from "./offline-queue";

const METHODS = ["cash", "mobile_money", "bank", "evc_plus", "zaad", "edahab", "mpesa"] as const;
type PayMethod = (typeof METHODS)[number];
const TERMS = [0, 7, 14, 30];

export type SaleLine = { product_id: string; bags: number; unit_price_minor?: number };
export type SalePayload = {
  branch_id: string;
  lines: SaleLine[];
  customer_id: string | null; // null = walk-in
  method: PayMethod | "credit";
  reference: string | null;
  paid_minor: number | null; // null = pays everything
  terms_days: number;
  credit_override: boolean; // owner ticked "let this one through"
  override_reason: string | null;
};
export type PaymentPayload = {
  customer_id: string;
  amount_minor: number;
  method: PayMethod;
  invoice_id: string | null;
  reference: string | null;
  paid_on: string | null; // YYYY-MM-DD
};

type R<T> = { ok: true; value: T } | { ok: false; error: string };
const bad = (error: string) => ({ ok: false as const, error });
const isInt = (v: unknown, min: number) => typeof v === "number" && Number.isSafeInteger(v) && v >= min;
const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const optKey = (v: unknown) => (v === null || v === undefined || v === "" ? null : isKey(v) ? v.toLowerCase() : undefined);

export function parseSale(p: unknown): R<SalePayload> {
  if (!p || typeof p !== "object") return bad("The sale is empty.");
  const o = p as Record<string, unknown>;
  if (!isKey(o.branch_id)) return bad("The branch is missing.");
  if (!Array.isArray(o.lines) || o.lines.length === 0 || o.lines.length > 50) return bad("The basket is empty.");
  const lines: SaleLine[] = [];
  for (const l of o.lines as Record<string, unknown>[]) {
    if (!l || !isKey(l.product_id) || !isInt(l.bags, 1) || (l.bags as number) > 100000) return bad("A line of the basket is not valid.");
    if (l.unit_price_minor !== undefined && l.unit_price_minor !== null && !isInt(l.unit_price_minor, 0)) return bad("A price in the basket is not valid.");
    lines.push({ product_id: l.product_id.toLowerCase(), bags: l.bags as number,
      ...(typeof l.unit_price_minor === "number" ? { unit_price_minor: l.unit_price_minor } : {}) });
  }
  const customer = optKey(o.customer_id);
  if (customer === undefined) return bad("The customer is not valid.");
  if (typeof o.method !== "string" || !(o.method === "credit" || (METHODS as readonly string[]).includes(o.method))) return bad("Choose how the customer pays.");
  if (o.method === "credit" && !customer) return bad("A walk-in customer cannot buy on credit.");
  const paid = o.paid_minor === null || o.paid_minor === undefined ? null : o.paid_minor;
  if (paid !== null && !isInt(paid, 0)) return bad("Write the amount paid now, for example 50.00");
  const terms = o.terms_days === undefined || o.terms_days === null ? 0 : o.terms_days;
  if (typeof terms !== "number" || !TERMS.includes(terms)) return bad("Payment terms must be on the spot, 7, 14 or 30 days.");
  return { ok: true, value: {
    branch_id: o.branch_id.toLowerCase(), lines, customer_id: customer, method: o.method as SalePayload["method"],
    reference: text(o.reference, 60), paid_minor: customer ? (paid as number | null) : null, terms_days: terms,
    credit_override: o.credit_override === true, override_reason: text(o.override_reason, 200),
  } };
}

export function parsePayment(p: unknown): R<PaymentPayload> {
  if (!p || typeof p !== "object") return bad("The payment is empty.");
  const o = p as Record<string, unknown>;
  if (!isKey(o.customer_id)) return bad("The customer is missing.");
  if (!isInt(o.amount_minor, 1)) return bad("Write the amount, for example 50.00");
  if (typeof o.method !== "string" || !(METHODS as readonly string[]).includes(o.method)) return bad("Choose how the customer paid.");
  const inv = optKey(o.invoice_id);
  if (inv === undefined) return bad("The invoice is not valid.");
  const day = o.paid_on === null || o.paid_on === undefined || o.paid_on === "" ? null : o.paid_on;
  if (day !== null && (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day))) return bad("The date is not valid.");
  return { ok: true, value: {
    customer_id: o.customer_id.toLowerCase(), amount_minor: o.amount_minor as number, method: o.method as PayMethod,
    invoice_id: inv, reference: text(o.reference, 60), paid_on: day as string | null,
  } };
}

/** Database errors that a person must fix (stock, credit, rules) vs. ones worth trying again later. */
export function isFinalDbError(code: string | null | undefined): boolean {
  const c = code ?? "";
  return c === "P0001" || c === "42501" || c.startsWith("22") || c.startsWith("23");
}
