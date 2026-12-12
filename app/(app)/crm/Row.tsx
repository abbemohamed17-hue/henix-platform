import Link from "next/link";
import { CrmContactForm } from "@/components/CrmContactForm";
import { CrmMessage } from "@/components/CrmMessage";
import { Money } from "@/components/Shell";
import { messagesFor, STAGES, type CrmRow, type MessageKey } from "@/lib/crm";
import { fmtDate } from "@/lib/format";

const stageLabel = (s: string) => STAGES.find((x) => x.key === s)?.label ?? s;

/** One customer in a CRM list: who, why, numbers, and the buttons to act. */
export function CrmCustomerRow({ r, why, wa, branch, backTo, openMessage }: {
  r: CrmRow; why: string[]; wa: MessageKey; branch: string; backTo: string; openMessage?: boolean;
}) {
  return (
    <div className="card">
      <div className="row between" style={{ alignItems: "flex-start", gap: 8 }}>
        <div>
          <Link href={`/customers/${r.customer_id}`}><b>{r.name}</b></Link>
          {r.company && <span className="muted"> · {r.company}</span>}
          <div className="muted small">{[r.phone, r.email, r.location].filter(Boolean).join(" · ")}</div>
        </div>
        <div className="row" style={{ gap: 4, flexWrap: "wrap", justifyContent: "flex-end" }}>
          {r.stage !== "customer" && <span className="badge">{stageLabel(r.stage)}</span>}
          {Number(r.open_minor) > 0 && <span className={`badge ${Number(r.overdue_minor) > 0 ? "warn" : ""}`}>Owes <Money minor={r.open_minor} currency={r.currency} /></span>}
        </div>
      </div>
      {why.length > 0 && <div className="row" style={{ gap: 6, margin: "6px 0", flexWrap: "wrap" }}>{why.map((w) => <span key={w} className="badge warn">{w}</span>)}</div>}
      <div className="small muted">
        {r.orders_count} order{r.orders_count === 1 ? "" : "s"}
        {r.last_order_at && <> · last {fmtDate(r.last_order_at)}</>}
        {r.usual_bags ? <> · usually {r.usual_bags} bags</> : null}
        {r.orders_count >= 2 && <> · every ~{r.usual_gap_days} days</>}
        {r.open_orders > 0 && <> · {r.open_orders} open order{r.open_orders === 1 ? "" : "s"}</>}
        {r.last_contact_at && <> · last contact {fmtDate(r.last_contact_at)}</>}
        {r.next_follow_up_on && <> · reminder {fmtDate(r.next_follow_up_on)}</>}
        {r.assigned_name && <> · 👤 {r.assigned_name}</>}
      </div>
      <div className="row" style={{ gap: 6, marginTop: 8, flexWrap: "wrap" }}>
        {r.phone && <a className="btn small secondary" href={`tel:${r.phone}`}>📞 Call</a>}
        <Link className="btn small secondary" href={`/quotes?new=1&customer=${r.customer_id}`}>Quote</Link>
        <Link className="btn small secondary" href={`/orders/new?customer=${r.customer_id}`}>New order</Link>
      </div>
      <details style={{ marginTop: 8 }} open={openMessage}>
        <summary className="small"><b>✍️ Write message</b> (ready text: WhatsApp, SMS{r.email ? " or email" : ""})</summary>
        <div style={{ marginTop: 8 }}><CrmMessage customerId={r.customer_id} phone={r.phone} email={r.email} messages={messagesFor(r, branch, wa)} /></div>
      </details>
      <details style={{ marginTop: 6 }}>
        <summary className="small">Log call / note</summary>
        <div style={{ marginTop: 8 }}><CrmContactForm customerId={r.customer_id} backTo={backTo} compact /></div>
      </details>
    </div>
  );
}
