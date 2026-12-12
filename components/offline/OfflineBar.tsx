"use client";
import Link from "next/link";
import { useEffect } from "react";
import { getQueue, KEEP_SENT_MS, syncNow } from "@/lib/offline-client";
import { fill, useOnline, useQueueItems } from "./useQueue";

const RETRY_EVERY_MS = 30000;

/**
 * Top-of-page notice for the offline queue, and the sync loop: send this person's saved items
 * when the phone comes online, every 30 seconds while some wait (with growing waits per item),
 * and when the app comes back to the front. No Background Sync needed: the app must be open.
 */
export function OfflineBar({ userId, labels }: { userId: string; labels: Record<string, string> }) {
  const online = useOnline();
  const { items, counts } = useQueueItems(userId);

  useEffect(() => {
    const q = getQueue();
    q.recover().then(() => q.pruneSent(KEEP_SENT_MS)).then(() => syncNow(userId, true)).catch(() => {});
    const now = () => { syncNow(userId, true).catch(() => {}); };
    const tick = () => { syncNow(userId).catch(() => {}); };
    const front = () => { if (document.visibilityState === "visible") tick(); };
    window.addEventListener("online", now);
    document.addEventListener("visibilitychange", front);
    const id = window.setInterval(tick, RETRY_EVERY_MS);
    return () => { window.removeEventListener("online", now); document.removeEventListener("visibilitychange", front); window.clearInterval(id); };
  }, [userId]);

  const mine = items.filter((i) => i.userId === userId);
  const sending = mine.some((i) => i.status === "sending");
  const signedOut = mine.some((i) => i.status === "waiting" && i.error === "signed_out");
  const list = <Link href="/offline">{labels.open_list}</Link>;

  if (!online) {
    return <div className="notice warn no-print" role="status"><b>{fill(labels.banner_offline, { n: counts.waiting })}</b> · {list}</div>;
  }
  if (counts.failed > 0) {
    return <div className="notice warn no-print" role="alert"><b>{fill(labels.banner_failed, { n: counts.failed })}</b> · {list}</div>;
  }
  if (counts.waiting > 0) {
    const text = signedOut ? labels.banner_signed_out : sending ? labels.banner_sending : labels.banner_waiting;
    return <div className="notice info no-print" role="status">{fill(text, { n: counts.waiting })} · {list}</div>;
  }
  return null;
}
