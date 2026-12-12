import { SubmitButton } from "@/components/SubmitButton";
import { RequestKey } from "@/components/RequestKey";
import { todayLocal } from "@/lib/format";
import { recordPayment } from "@/app/(app)/orders/actions";
import type { T } from "@/lib/i18n";
import { formatMinor } from "@/lib/money";
import { methodsFor } from "@/lib/payments";

type Inv = { invoice_id: string; number: string; open_minor: number; currency: string };

export function PaymentForm({ t, customerId, invoices, backTo, currency, preset }: {
  t: T; customerId: string; invoices: Inv[]; backTo: string; currency: string; preset?: string;
}) {
  const open = invoices.filter((i) => Number(i.open_minor) > 0);
  const first = open.find((i) => i.invoice_id === preset) ?? open[0];
  return (
    <form action={recordPayment}>
      <RequestKey />
      <input type="hidden" name="customer_id" value={customerId} />
      <input type="hidden" name="back" value={backTo} />
      <div className="form-grid">
        <div className="field"><label>{t("money.for_invoice")}</label>
          <select name="invoice_id" defaultValue={first?.invoice_id ?? ""}>
            {open.map((i) => <option key={i.invoice_id} value={i.invoice_id}>{i.number} · {formatMinor(i.open_minor, i.currency)}</option>)}
            <option value="">{t("money.no_invoice")}</option>
          </select></div>
        <div className="field"><label>{t("common.amount")} ({currency})</label>
          <input name="amount" inputMode="decimal" required defaultValue={first ? (Number(first.open_minor) / 100).toFixed(2) : ""} /></div>
        <div className="field"><label>{t("money.method")}</label>
          <select name="method" defaultValue="cash">
            {methodsFor(currency).map((m) => <option key={m} value={m}>{t(`method.${m}`)}</option>)}
          </select></div>
        <div className="field"><label>{t("money.reference")}</label>
          <input name="reference" maxLength={60} autoCapitalize="characters" placeholder={t("money.reference_hint")} /></div>
        <div className="field"><label>{t("common.date")}</label><input type="date" name="paid_on" defaultValue={todayLocal()} /></div>
      </div>
      <SubmitButton className="btn accent">{t("money.add_payment")}</SubmitButton>
    </form>
  );
}
