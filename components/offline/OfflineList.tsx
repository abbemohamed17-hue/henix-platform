"use client";
import Link from "next/link";
import { useState } from "react";
import { getQueue, syncNow } from "@/lib/offline-client";
import type { QueueItem } from "@/lib/offline-queue";
import { clock, fill, useOnline, useQueueItems } from "./useQueue";

/** Everything saved on this phone: waiting, sent (kept 3 days as proof), failed with the database reason. */
export function OfflineList({ userId, labels }: { userId: string; labels: Record<string, string> }) {
  const { items, ready } = useQueueItems();
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  if (!ready) return null;
  if (items.length === 0) return <p className="muted">{labels.empty}</p>;

  const sendAll = async () => { setBusy(true); try { await syncNow(userId, true); } finally { setBusy(false); } };
  const retry = async (i: QueueItem) => { await getQueue().retry(i.key); if (online) await getQueue().sendNow(i.key); };
  const remove = async (i: QueueItem) => { if (window.confirm(labels.remove_confirm)) await getQueue().discard(i.key); };
  const badge = (s: QueueItem["status"]) => s === "sent" ? "ok" : s === "failed" ? "bad" : "warn";

  return (
    <>
      {items.some((i) => i.userId === userId && i.status === "waiting") && (
        <button type="button" className="btn accent" disabled={busy || !online} onClick={sendAll} style={{ marginBottom: 12 }}>{labels.send_now}</button>
      )}
      {[...items].reverse().map((i) => {
        const r = (i.result ?? {}) as Record<string, string>;
        return (
          <div key={i.key} className="card" style={{ marginBottom: 10 }}>
            <div className="row between">
              <b>{i.kind === "counter_sale" ? labels.kind_sale : labels.kind_payment}</b>
              <span className={`badge ${badge(i.status)}`}>{labels[`status_${i.status}`]}</span>
            </div>
            <p style={{ margin: "6px 0" }}>{i.summary}</p>
            <p className="small muted">
              {fill(labels.saved_at, { time: clock(i.savedAt) })}
              {i.sentAt && <> · {fill(labels.sent_at, { time: clock(i.sentAt) })}</>}
              {i.status !== "sent" && i.attempts > 0 && <> · {fill(labels.tries, { n: i.attempts })}</>}
            </p>
            {i.userId !== userId && i.status !== "sent" && <p className="small badge warn">{labels.other_user}</p>}
            {i.status === "failed" && <div className="notice warn" role="alert">{i.error}</div>}
            {i.status === "waiting" && i.error && i.error !== "signed_out" && <p className="small muted">{i.error}</p>}
            <div className="row">
              {i.status === "sent" && r.invoice_id && <Link className="btn small secondary" href={`/invoices/${r.invoice_id}?kind=receipt`}>{labels.open_receipt}</Link>}
              {i.status === "sent" && r.order_id && <Link className="btn small secondary" href={`/orders/${r.order_id}`}>{labels.open_order}</Link>}
              {i.status === "failed" && i.userId === userId && <button type="button" className="btn small" onClick={() => retry(i)}>{labels.retry}</button>}
              {i.status !== "sending" && <button type="button" className="btn small secondary" onClick={() => remove(i)}>{labels.remove}</button>}
            </div>
          </div>
        );
      })}
    </>
  );
}
