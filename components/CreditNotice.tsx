import { creditCheck, creditText, type CreditNumbers } from "@/lib/credit";
import { formatMinor } from "@/lib/money";
import { SubmitButton } from "./SubmitButton";

/** Warning or block for a sale on credit (A4). The database checks again; this only tells staff first.
 *  The owner gets one button that sends the same form with a one-time permission. */
export function CreditNotice({ n, extra, currency, isOwner, labels }: {
  n: CreditNumbers; extra: number; currency: string; isOwner: boolean;
  labels: { warn: string; block: string; ownerOnly: string; letThrough: string; reason: string };
}) {
  if (extra <= 0) return null;
  const r = creditCheck(n, extra);
  if (r.state === "ok") return null;
  return (
    <div className={`notice ${r.state === "block" ? "bad" : "warn"}`} role="status">
      <b>{r.state === "block" ? labels.block : labels.warn}</b>
      {n.limit !== null && <> · {formatMinor(r.after, currency)} of {formatMinor(n.limit, currency)} ({r.pct}%)</>}
      <ul style={{ margin: "4px 0 0 18px", padding: 0 }}>{r.reasons.map((x) => <li key={x}>{creditText(x, n.overdueDays)}</li>)}</ul>
      {r.state === "block" && (isOwner ? (
        <div className="row" style={{ gap: 6, marginTop: 8, flexWrap: "wrap" }}>
          <input name="override_reason" placeholder={labels.reason} maxLength={200} style={{ flex: 1, minWidth: 160 }} />
          <SubmitButton className="btn secondary" name="credit_override" value="1" pendingText="…">{labels.letThrough}</SubmitButton>
        </div>
      ) : <div className="small" style={{ marginTop: 6 }}>{labels.ownerOnly}</div>)}
    </div>
  );
}

/** Used / limit bar and status for the customer card. */
export function CreditBar({ n, currency }: { n: CreditNumbers; currency: string }) {
  const r = creditCheck(n, 0);
  const pct = Math.min(100, r.pct ?? 0);
  return (
    <div>
      {n.limit !== null ? (
        <>
          <div className="small">Used {formatMinor(n.used, currency)} of {formatMinor(n.limit, currency)} ({r.pct}%)</div>
          <div className={`credit-bar ${r.state}`} aria-label={`credit used ${r.pct}%`}><span style={{ width: `${pct}%` }} /></div>
        </>
      ) : <div className="small muted">No credit limit · open {formatMinor(n.used, currency)}</div>}
      <span className={`badge ${r.state === "ok" ? "ok" : r.state === "warn" ? "warn" : "bad"}`}>
        {r.state === "ok" ? "Credit OK" : r.state === "warn" ? "Credit warning" : "Credit blocked"}
      </span>
      {r.reasons.map((x) => <span key={x} className="small muted"> · {creditText(x, n.overdueDays)}</span>)}
    </div>
  );
}
