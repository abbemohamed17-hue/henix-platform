import { PaymentFormClient } from "@/components/PaymentFormClient";
import { offlineLabels } from "@/components/offline/labels";
import { todayLocal } from "@/lib/format";
import type { T } from "@/lib/i18n";
import { formatMinor } from "@/lib/money";
import { methodsFor } from "@/lib/payments";
import { getMe } from "@/lib/session";

type Inv = { invoice_id: string; number: string; open_minor: number; currency: string };

/** Payment entry (works offline: see PaymentFormClient). The page around it has already checked the role. */
export async function PaymentForm({ t, customerId, invoices, currency, preset }: {
  t: T; customerId: string; invoices: Inv[]; backTo: string; currency: string; preset?: string;
}) {
  const me = await getMe();
  if (!me) return null;
  const open = invoices.filter((i) => Number(i.open_minor) > 0);
  const first = open.find((i) => i.invoice_id === preset) ?? open[0];
  return (
    <PaymentFormClient customerId={customerId} branchId={me.branch.id} userId={me.id} currency={currency} today={todayLocal()}
      invoices={open.map((i) => ({ value: i.invoice_id, label: `${i.number} · ${formatMinor(i.open_minor, i.currency)}` }))}
      firstInvoice={first?.invoice_id ?? ""} firstAmount={first ? (Number(first.open_minor) / 100).toFixed(2) : ""}
      methods={methodsFor(currency).map((m) => ({ value: m, label: t(`method.${m}`) }))}
      labels={{
        ...offlineLabels(t), for_invoice: t("money.for_invoice"), no_invoice: t("money.no_invoice"), amount: t("common.amount"),
        method: t("money.method"), reference: t("money.reference"), reference_hint: t("money.reference_hint"), date: t("common.date"),
        add_payment: t("money.add_payment"), bad_amount: t("err.generic", { what: t("common.amount") }),
      }} />
  );
}
