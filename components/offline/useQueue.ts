"use client";
import { useEffect, useState } from "react";
import { getQueue, onQueueChange } from "@/lib/offline-client";
import { countItems, type Counts, type QueueItem } from "@/lib/offline-queue";

/** Fill {n} / {time} in a label made by the server translator. */
export const fill = (s: string, vars: Record<string, string | number>) =>
  Object.entries(vars).reduce((a, [k, v]) => a.replaceAll(`{${k}}`, String(v)), s);

export const clock = (ms: number) =>
  new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Online flag that follows the browser (false only when the phone knows it has no network). */
export function useOnline(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const up = () => setOnline(navigator.onLine);
    up();
    window.addEventListener("online", up);
    window.addEventListener("offline", up);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", up); };
  }, []);
  return online;
}

/** The items saved on this phone, kept up to date (this tab and other tabs). */
export function useQueueItems(userId?: string): { items: QueueItem[]; counts: Counts; ready: boolean } {
  const [items, setItems] = useState<QueueItem[]>([]);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    const load = () => getQueue().items().then((x) => { if (live) { setItems(x); setReady(true); } }).catch(() => setReady(true));
    load();
    const off = onQueueChange(load);
    return () => { live = false; off(); };
  }, []);
  return { items, counts: countItems(items, userId), ready };
}
