// Credit block rules (A4). The database decides (migration 0062, _credit_state / _credit_gate);
// this is the same rule for the screens, so staff see the warning before they press Sell.
// There is no branch settings table, so the numbers are constants here and in the migration.

export const CREDIT_WARN_PCT = 80;     // warning above this share of the credit limit
export const CREDIT_BLOCK_PCT = 100;   // blocked above this share
export const CREDIT_OVERDUE_DAYS = 15; // blocked (only a warning without a limit) when an invoice is this many days past due

export type CreditReason = "overdue" | "over_limit" | "near_limit";
export type CreditState = "ok" | "warn" | "block";
export type CreditNumbers = { limit: number | null; used: number; overdueDays: number };

/** extra = the unpaid part of the new sale (0 for the customer card). Integer minor units only. */
export function creditCheck({ limit, used, overdueDays }: CreditNumbers, extra = 0) {
  const after = used + Math.max(0, extra);
  const reasons: CreditReason[] = [];
  let state: CreditState = "ok";
  if (overdueDays > CREDIT_OVERDUE_DAYS) {
    reasons.push("overdue");
    state = limit === null ? "warn" : "block";
  }
  if (limit !== null) {
    if (after * 100 > limit * CREDIT_BLOCK_PCT) { reasons.push("over_limit"); state = "block"; }
    else if (after * 100 > limit * CREDIT_WARN_PCT) { reasons.push("near_limit"); if (state === "ok") state = "warn"; }
  }
  const pct = limit === null ? null : limit === 0 ? (after > 0 ? 999 : 0) : Math.floor((after * 100) / limit);
  return { state, reasons, after, pct };
}

/** One plain sentence per reason, for staff. */
export function creditText(r: CreditReason, overdueDays: number): string {
  if (r === "overdue") return `An invoice is ${overdueDays} days past its due date (more than ${CREDIT_OVERDUE_DAYS}).`;
  if (r === "over_limit") return "This sale goes over the credit limit.";
  return `Over ${CREDIT_WARN_PCT}% of the credit limit is used.`;
}

/** Labels for CreditNotice from the translation keys. */
export const creditLabels = (t: (k: "credit.warn" | "credit.block" | "credit.owner_only" | "credit.let_through" | "credit.reason") => string) => ({
  warn: t("credit.warn"), block: t("credit.block"), ownerOnly: t("credit.owner_only"),
  letThrough: t("credit.let_through"), reason: t("credit.reason"),
});
