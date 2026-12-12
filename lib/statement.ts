// Customer statement: labels and the WhatsApp text. Pure (no server imports).
import { formatMinor } from "./money";
import { methodWithRef } from "./payments";

export type StatementRow = {
  line: number; entry_date: string; kind: string; number: string | null; detail: string | null;
  method: string | null; reference: string | null; amount_minor: number | string; balance_minor: number | string; currency: string;
};

export const KIND_LABEL: Record<string, string> = {
  opening: "Opening balance", closing: "Closing balance", invoice: "Invoice", correction: "Correction",
  void: "Invoice cancelled", payment: "Payment", refund: "Money given back", undo: "Payment undone",
};

/** One line of text for the details column. */
export function rowDetail(r: StatementRow): string {
  if (r.kind === "invoice") return r.detail ? `Order ${r.detail}` : "";
  if (r.kind === "payment") return [r.method ? methodWithRef(r.method, r.reference) : "", r.detail ? `for ${r.detail}` : ""].filter(Boolean).join(" ");
  if (r.kind === "refund" || r.kind === "undo") return [r.detail, r.reference].filter(Boolean).join(" · ");
  return r.detail ?? "";
}

/** Debit raises what the customer owes; credit lowers it. */
export const debitCredit = (r: StatementRow) => {
  const a = Number(r.amount_minor);
  return { debit: a > 0 ? a : 0, credit: a < 0 ? -a : 0 };
};

export const balanceWords = (minor: number, currency: string) =>
  minor > 0 ? `you owe ${formatMinor(minor, currency)}` : minor < 0 ? `we owe you ${formatMinor(-minor, currency)}` : "nothing open";

export function statementWhatsappText(o: {
  customer: string; branch: string; from: string; to: string; currency: string; opening: number; closing: number; pageUrl?: string | null;
}) {
  return [
    `Hello ${o.customer}, this is your Henix ${o.branch} statement for ${o.from} to ${o.to}.`,
    `Opening balance: ${formatMinor(o.opening, o.currency)}`,
    `Closing balance: ${formatMinor(o.closing, o.currency)} (${balanceWords(o.closing, o.currency)})`,
    o.pageUrl ? `See every invoice and payment on your page: ${o.pageUrl}` : "",
    "Thank you, Henix Feeds",
  ].filter(Boolean).join("\n");
}
