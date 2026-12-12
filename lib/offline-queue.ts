// Offline queue: counter sales and payments entered without a connection are saved on the phone
// and sent when the network is back. Pure logic with a storage adapter (IndexedDB in the browser,
// MemoryStore in tests) and a send function, so it can be tested without a browser.
//
// Exactly once: every item carries a key made on the phone when it was saved. The database keeps
// (branch, key) -> result in the same transaction as the sale, so sending the same item again
// (the answer was lost on a weak connection) returns the first result and creates nothing.
// Nothing is ever dropped silently: an item the database refuses stays as "failed" with the
// reason until a person fixes it by hand and removes it.

export type QueueKind = "counter_sale" | "payment";
export type QueueStatus = "waiting" | "sending" | "sent" | "failed";

export type QueueItem = {
  key: string;
  kind: QueueKind;
  userId: string; // only this person's login sends it (shared phones)
  branchId: string;
  payload: Record<string, unknown>;
  summary: string; // one line for the list, e.g. "Walk-in · 3 bags · $75.00"
  savedAt: number;
  status: QueueStatus;
  attempts: number;
  lastTryAt: number | null;
  nextTryAt: number;
  error: string | null; // database reason when failed; last network problem while waiting
  result: Record<string, unknown> | null;
  sentAt: number | null;
};

export type SendOutcome =
  | { type: "ok"; result: Record<string, unknown> }
  | { type: "rejected"; error: string } // the database said no: needs a person
  | { type: "offline"; error?: string } // no answer: try again later with the same key
  | { type: "signed_out" }; // the login ended: try again after logging in

export interface QueueStore {
  list(): Promise<QueueItem[]>;
  get(key: string): Promise<QueueItem | undefined>;
  put(item: QueueItem): Promise<void>;
  delete(key: string): Promise<void>;
}

export type Sender = (item: QueueItem) => Promise<SendOutcome>;

/** Storage for tests (and a fallback when IndexedDB is not available). */
export class MemoryStore implements QueueStore {
  private m = new Map<string, QueueItem>();
  async list() { return [...this.m.values()].map((x) => ({ ...x })); }
  async get(key: string) { const v = this.m.get(key); return v ? { ...v } : undefined; }
  async put(item: QueueItem) { this.m.set(item.key, { ...item }); }
  async delete(key: string) { this.m.delete(key); }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isKey = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

/** Wait before the next try after `attempts` failed network tries: 5 s, 10 s, 20 s … at most 5 minutes. */
export function backoffMs(attempts: number): number {
  if (attempts <= 0) return 0;
  return Math.min(5000 * 2 ** (attempts - 1), 5 * 60 * 1000);
}

export type Counts = { waiting: number; failed: number; sent: number };

export function countItems(items: QueueItem[], userId?: string): Counts {
  const mine = userId ? items.filter((i) => i.userId === userId) : items;
  return {
    waiting: mine.filter((i) => i.status === "waiting" || i.status === "sending").length,
    failed: mine.filter((i) => i.status === "failed").length,
    sent: mine.filter((i) => i.status === "sent").length,
  };
}

export type NewItem = Pick<QueueItem, "key" | "kind" | "userId" | "branchId" | "payload" | "summary">;

export class OfflineQueue {
  private busy = false;
  private inFlight = new Set<string>();
  private listeners = new Set<() => void>();

  constructor(private store: QueueStore, private send: Sender, private now: () => number = Date.now) {}

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
  private changed() { for (const fn of this.listeners) { try { fn(); } catch { /* a listener must not stop the queue */ } } }

  /** All items, oldest first. */
  async items(): Promise<QueueItem[]> {
    return (await this.store.list()).sort((a, b) => a.savedAt - b.savedAt || a.key.localeCompare(b.key));
  }

  /** Save on the phone. The same key saved twice keeps the first item (a double tap queues once). */
  async add(n: NewItem): Promise<QueueItem> {
    if (!isKey(n.key)) throw new Error("the item needs a key (uuid)");
    const old = await this.store.get(n.key);
    if (old) return old;
    const t = this.now();
    const item: QueueItem = { ...n, savedAt: t, status: "waiting", attempts: 0, lastTryAt: null, nextTryAt: t, error: null, result: null, sentAt: null };
    await this.store.put(item);
    this.changed();
    return item;
  }

  /** After the app was closed in the middle of a send: those items wait again (the key makes the resend safe). */
  async recover(): Promise<number> {
    let n = 0;
    for (const i of await this.store.list()) {
      if (i.status === "sending" && !this.inFlight.has(i.key)) { await this.store.put({ ...i, status: "waiting", nextTryAt: this.now() }); n++; }
    }
    if (n) this.changed();
    return n;
  }

  /** Send one item now, whatever its wait time. Returns what happened, or null if it cannot be sent now. */
  async sendNow(key: string): Promise<SendOutcome | null> {
    const item = await this.store.get(key);
    if (!item || item.status === "sent" || item.status === "failed" || this.inFlight.has(key)) return null;
    return this.sendItem(item);
  }

  private async sendItem(item: QueueItem): Promise<SendOutcome> {
    this.inFlight.add(item.key);
    const t = this.now();
    await this.store.put({ ...item, status: "sending", lastTryAt: t });
    this.changed();
    let out: SendOutcome;
    try { out = await this.send(item); } catch (e) { out = { type: "offline", error: e instanceof Error ? e.message : String(e) }; }
    const cur = (await this.store.get(item.key)) ?? item;
    const done = this.now();
    if (out.type === "ok") {
      await this.store.put({ ...cur, status: "sent", result: out.result, error: null, sentAt: done, attempts: cur.attempts + 1 });
    } else if (out.type === "rejected") {
      await this.store.put({ ...cur, status: "failed", error: out.error, attempts: cur.attempts + 1 });
    } else {
      const attempts = cur.attempts + 1;
      await this.store.put({ ...cur, status: "waiting", attempts, nextTryAt: done + backoffMs(attempts),
        error: out.type === "signed_out" ? "signed_out" : out.error ?? null });
    }
    this.inFlight.delete(item.key);
    this.changed();
    return out;
  }

  /**
   * Send this person's waiting items, oldest first, one at a time. Stops at the first network
   * problem (the rest would fail the same way). `force` ignores the wait between tries
   * (the phone just came online, or a person pressed "Send now").
   */
  async flush(userId: string, opts: { force?: boolean } = {}): Promise<{ sent: number; failed: number; waiting: number }> {
    const res = { sent: 0, failed: 0, waiting: 0 };
    if (this.busy) return res;
    this.busy = true;
    try {
      for (const item of await this.items()) {
        if (item.userId !== userId || item.status !== "waiting" || this.inFlight.has(item.key)) continue;
        if (!opts.force && item.nextTryAt > this.now()) continue;
        const out = await this.sendItem(item);
        if (out.type === "ok") res.sent++;
        else if (out.type === "rejected") res.failed++;
        else break;
      }
      res.waiting = countItems(await this.store.list(), userId).waiting;
      return res;
    } finally {
      this.busy = false;
    }
  }

  /** A failed item after the cause was fixed (stock received, credit allowed): send again with the same key. */
  async retry(key: string): Promise<boolean> {
    const item = await this.store.get(key);
    if (!item || item.status !== "failed") return false;
    await this.store.put({ ...item, status: "waiting", error: null, attempts: 0, nextTryAt: this.now() });
    this.changed();
    return true;
  }

  /** A person removes an item on purpose (done by hand, or entered by mistake). Never while it is being sent. */
  async discard(key: string): Promise<boolean> {
    const item = await this.store.get(key);
    if (!item || item.status === "sending" || this.inFlight.has(key)) return false;
    await this.store.delete(key);
    this.changed();
    return true;
  }

  /** Sent items are kept a while as a receipt on the phone, then cleared. Waiting and failed items are never cleared. */
  async pruneSent(maxAgeMs: number): Promise<number> {
    let n = 0;
    const limit = this.now() - maxAgeMs;
    for (const i of await this.store.list()) {
      if (i.status === "sent" && (i.sentAt ?? 0) < limit) { await this.store.delete(i.key); n++; }
    }
    if (n) this.changed();
    return n;
  }
}
