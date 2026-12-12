// Browser side of the offline queue: IndexedDB storage, the send call to /api/offline/send and one
// shared queue per tab. Used only from client components.
import { MemoryStore, OfflineQueue, type QueueItem, type QueueStore, type SendOutcome } from "./offline-queue";

const DB = "henix-offline";
const STORE = "queue";
export const SEND_TIMEOUT_MS = 20000;
export const KEEP_SENT_MS = 3 * 24 * 60 * 60 * 1000;
export const PAGES_CACHE = "henix-pages-v1";

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}

/** The queue kept in IndexedDB: it survives closing the browser and restarting the phone. */
export class IdbStore implements QueueStore {
  private db: Promise<IDBDatabase> | null = null;
  private open() {
    this.db ??= new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: "key" }); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return this.db;
  }
  private async tx(mode: IDBTransactionMode) { return (await this.open()).transaction(STORE, mode).objectStore(STORE); }
  async list() { return req((await this.tx("readonly")).getAll() as IDBRequest<QueueItem[]>); }
  async get(key: string) { return req((await this.tx("readonly")).get(key) as IDBRequest<QueueItem | undefined>); }
  async put(item: QueueItem) {
    const s = await this.tx("readwrite");
    await req(s.put(item));
    await new Promise<void>((res, rej) => { s.transaction.oncomplete = () => res(); s.transaction.onerror = () => rej(s.transaction.error); });
  }
  async delete(key: string) {
    const s = await this.tx("readwrite");
    await req(s.delete(key));
    await new Promise<void>((res, rej) => { s.transaction.oncomplete = () => res(); s.transaction.onerror = () => rej(s.transaction.error); });
  }
}

/** One send: the answer is JSON; a redirect to the login page means the login ended. */
export async function sendToServer(item: QueueItem): Promise<SendOutcome> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SEND_TIMEOUT_MS);
  try {
    const res = await fetch("/api/offline/send", {
      method: "POST", credentials: "same-origin", cache: "no-store", signal: ctrl.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key: item.key, kind: item.kind, payload: item.payload, savedAt: item.savedAt }),
    });
    if (res.redirected || res.status === 401) return { type: "signed_out" };
    if (!(res.headers.get("content-type") ?? "").includes("application/json")) return { type: "offline", error: `The server answered ${res.status}.` };
    const out = (await res.json()) as SendOutcome;
    if (out && (out.type === "ok" || out.type === "rejected" || out.type === "offline" || out.type === "signed_out")) return out;
    return { type: "offline", error: "Unexpected answer." };
  } catch (e) {
    return { type: "offline", error: ctrl.signal.aborted ? "No answer within 20 seconds." : e instanceof Error ? e.message : "No connection." };
  } finally {
    clearTimeout(timer);
  }
}

let queue: OfflineQueue | null = null;
const listeners = new Set<() => void>();
let channel: BroadcastChannel | null = null;

/** The tab's queue. Other tabs are told about changes (BroadcastChannel), so every banner agrees. */
export function getQueue(): OfflineQueue {
  if (queue) return queue;
  const store: QueueStore = typeof indexedDB !== "undefined" ? new IdbStore() : new MemoryStore();
  queue = new OfflineQueue(store, sendToServer);
  const ping = () => listeners.forEach((f) => f());
  if (typeof BroadcastChannel !== "undefined") {
    // a channel never delivers to its own sender: no echo loop
    channel = new BroadcastChannel("henix-offline");
    channel.onmessage = ping;
    queue.onChange(() => { channel?.postMessage("changed"); ping(); });
  } else {
    queue.onChange(ping);
  }
  return queue;
}

/** Called when this tab's or another tab's queue changed. */
export function onQueueChange(fn: () => void): () => void {
  getQueue();
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** A random key made on the phone (uuid v4). */
export function newKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Send this person's waiting items. One tab at a time when the browser can lock (the key makes a double send harmless anyway). */
export async function syncNow(userId: string, force = false) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  const q = getQueue();
  const locks = (typeof navigator !== "undefined" ? (navigator as Navigator & { locks?: LockManager }).locks : undefined);
  if (locks) await locks.request("henix-offline-sync", { ifAvailable: true }, async (lock) => { if (lock) await q.flush(userId, { force }); });
  else await q.flush(userId, { force });
}
