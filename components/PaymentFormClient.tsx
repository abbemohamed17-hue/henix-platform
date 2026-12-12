"use client";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { getQueue, newKey } from "@/lib/offline-client";
import { toMinor } from "@/lib/money";

type Opt = { value: string; label: string };

/** Payment entry that also works without internet: saved on the phone first (with its key), sent at once
 *  when possible, otherwise sent by itself later, exactly once (record_payment_once keeps the key). */
export function PaymentFormClient({ customerId, branchId, userId, currency, invoices, firstInvoice, firstAmount, methods, today, labels }: {
  customerId: string; branchId: string; userId: string; currency: string; invoices: Opt[]; firstInvoice: string; firstAmount: string;
  methods: Opt[]; today: string; labels: Record<string, string>;
}) {
  const router = useRouter();
  const [key, setKey] = useState(() => newKey());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: "ok" | "warn"; text: string } | null>(null);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget);
    const amount = toMinor(String(f.get("amount") ?? ""));
    if (!amount) { setNote({ kind: "warn", text: labels.bad_amount }); return; }
    const invoice = String(f.get("invoice_id") ?? "");
    const method = String(f.get("method") ?? "cash");
    const payload = {
      customer_id: customerId, amount_minor: amount, method, invoice_id: invoice || null,
      reference: String(f.get("reference") ?? "").trim() || null, paid_on: String(f.get("paid_on") ?? "") || null,
    };
    const inv = invoices.find((i) => i.value === invoice)?.label.split(" · ")[0] ?? labels.no_invoice;
    const meth = methods.find((m) => m.value === method)?.label ?? method;
    setBusy(true);
    setNote(null);
    const q = getQueue();
    try {
      await q.add({ key, kind: "payment", userId, branchId, payload,
        summary: `${inv} · ${currency} ${(amount / 100).toFixed(2)} · ${meth}${payload.reference ? ` · ${payload.reference}` : ""}` });
      const out = navigator.onLine ? await q.sendNow(key) : null;
      if (out?.type === "rejected") {
        await q.discard(key);
        setNote({ kind: "warn", text: out.error });
        setBusy(false);
        return;
      }
      if (out?.type === "ok") { setNote({ kind: "ok", text: labels.payment_saved }); router.refresh(); }
      else setNote({ kind: "ok", text: out === null ? labels.saved_sale : out.type === "signed_out" ? labels.saved_login : labels.saved_slow });
      setKey(newKey()); // a fresh form (the key also remounts the fields)
    } catch {
      setNote({ kind: "warn", text: "This phone could not save the payment. Try again." });
    }
    setBusy(false);
  };

  return (
    <form onSubmit={submit} key={key}>
      {note && <div className={`notice ${note.kind}`} role={note.kind === "warn" ? "alert" : "status"}>{note.text}</div>}
      <div className="form-grid">
        <div className="field"><label>{labels.for_invoice}</label>
          <select name="invoice_id" defaultValue={firstInvoice}>
            {invoices.map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}
            <option value="">{labels.no_invoice}</option>
          </select></div>
        <div className="field"><label>{labels.amount} ({currency})</label>
          <input name="amount" inputMode="decimal" required defaultValue={firstAmount} /></div>
        <div className="field"><label>{labels.method}</label>
          <select name="method" defaultValue="cash">
            {methods.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select></div>
        <div className="field"><label>{labels.reference}</label>
          <input name="reference" maxLength={60} autoCapitalize="characters" placeholder={labels.reference_hint} /></div>
        <div className="field"><label>{labels.date}</label><input type="date" name="paid_on" defaultValue={today} /></div>
      </div>
      <button type="submit" className="btn accent" disabled={busy} aria-busy={busy}>{busy ? "Saving…" : labels.add_payment}</button>
    </form>
  );
}
