// Payment methods and transaction references. Pure: used by forms, lists, PDFs and tests.

export type Method = "cash" | "evc_plus" | "zaad" | "edahab" | "mpesa" | "bank" | "mobile_money";

/** Mobile money services whose payments need the transaction code from the SMS. */
export const MOBILE_METHODS = ["evc_plus", "zaad", "edahab", "mpesa"] as const;

export const METHOD_LABEL: Record<string, string> = {
  cash: "Cash", evc_plus: "EVC Plus", zaad: "Zaad", edahab: "eDahab", mpesa: "M-Pesa",
  bank: "Bank", mobile_money: "Mobile money",
};

/** Methods offered for new payments: Somalia (USD) and Kenya (KES) use different mobile money. */
export function methodsFor(currency: string): Method[] {
  return currency === "KES" ? ["cash", "mpesa", "bank"] : ["cash", "evc_plus", "zaad", "edahab", "bank"];
}

export const needsReference = (m: string) => (MOBILE_METHODS as readonly string[]).includes(m);

export const methodLabel = (m: string | null | undefined) => (m ? METHOD_LABEL[m] ?? m : "");

/** Same comparison the database uses for duplicate checks: no spaces, upper case. */
export const referenceKey = (r: string | null | undefined) => (r ?? "").replace(/\s/g, "").toUpperCase();

/** "EVC Plus · AB123" for lists and receipts. */
export const methodWithRef = (m: string, ref?: string | null) => (ref ? `${methodLabel(m)} · ${ref}` : methodLabel(m));
