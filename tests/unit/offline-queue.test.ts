import { describe, expect, it } from "vitest";
import { backoffMs, countItems, MemoryStore, OfflineQueue, type QueueItem, type SendOutcome } from "@/lib/offline-queue";
import { isFinalDbError, parsePayment, parseSale } from "@/lib/offline-payload";

const U = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const B = "33333333-3333-4333-8333-333333333333";
const P = "44444444-4444-4444-8444-444444444444";
const key = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** A fake server that does the work once per key, like post_counter_sale_once. */
function fakeServer() {
  const done = new Map<string, Record<string, unknown>>();
  const calls: string[] = [];
  let mode: "up" | "down" | "lose-answer" | "reject" | "signed_out" = "up";
  const send = async (i: QueueItem): Promise<SendOutcome> => {
    calls.push(i.key);
    if (mode === "down") return { type: "offline", error: "No connection." };
    if (mode === "signed_out") return { type: "signed_out" };
    if (mode === "reject") return { type: "rejected", error: "Not enough stock: Dairy Meal 70kg" };
    if (!done.has(i.key)) done.set(i.key, { order_id: `order-${done.size + 1}` });
    if (mode === "lose-answer") throw new TypeError("Failed to fetch");
    return { type: "ok", result: done.get(i.key)! };
  };
  return { send, done, calls, set: (m: typeof mode) => { mode = m; } };
}

function setup() {
  let t = 1_000_000;
  const clock = { now: () => t, add: (ms: number) => { t += ms; } };
  const srv = fakeServer();
  const store = new MemoryStore();
  const q = new OfflineQueue(store, srv.send, clock.now);
  const add = (n: number, userId = U) => { clock.add(1); return q.add({ key: key(n), kind: "counter_sale", userId, branchId: B, payload: { n }, summary: `sale ${n}` }); };
  return { q, srv, store, clock, add };
}

describe("offline queue", () => {
  it("saves on the phone and sends in order when the network is back", async () => {
    const { q, srv, add } = setup();
    srv.set("down");
    await add(1); await add(2);
    expect((await q.flush(U, { force: true })).sent).toBe(0);
    expect(srv.calls).toEqual([key(1)]); // stops at the first network problem
    expect(countItems(await q.items(), U)).toEqual({ waiting: 2, failed: 0, sent: 0 });
    srv.set("up");
    const r = await q.flush(U, { force: true });
    expect(r).toEqual({ sent: 2, failed: 0, waiting: 0 });
    expect((await q.items()).map((i) => i.status)).toEqual(["sent", "sent"]);
    expect(srv.done.size).toBe(2);
  });

  it("a lost answer is sent again with the same key: one sale on the server", async () => {
    const { q, srv, add, clock } = setup();
    await add(1);
    srv.set("lose-answer");
    await q.flush(U, { force: true });
    const [i] = await q.items();
    expect(i.status).toBe("waiting");
    expect(i.attempts).toBe(1);
    expect(i.error).toBe("Failed to fetch");
    srv.set("up");
    // not before the wait is over, unless forced
    expect((await q.flush(U)).sent).toBe(0);
    clock.add(backoffMs(1));
    expect((await q.flush(U)).sent).toBe(1);
    expect(srv.calls).toEqual([key(1), key(1)]);
    expect(srv.done.size).toBe(1);
    expect((await q.items())[0].result).toEqual({ order_id: "order-1" });
  });

  it("a refused item becomes failed with the reason, is never dropped, and can be tried again by hand", async () => {
    const { q, srv, add } = setup();
    await add(1);
    srv.set("reject");
    expect(await q.flush(U, { force: true })).toEqual({ sent: 0, failed: 1, waiting: 0 });
    let [i] = await q.items();
    expect(i.status).toBe("failed");
    expect(i.error).toMatch(/not enough stock/i);
    // further syncs leave it alone
    await q.flush(U, { force: true });
    expect(srv.calls.length).toBe(1);
    expect(await q.pruneSent(0)).toBe(0);
    expect((await q.items()).length).toBe(1);
    srv.set("up");
    expect(await q.retry(i.key)).toBe(true);
    await q.flush(U, { force: true });
    [i] = await q.items();
    expect(i.status).toBe("sent");
    expect(i.key).toBe(key(1)); // same key
  });

  it("other items continue after a refused one", async () => {
    const { q, srv, add } = setup();
    await add(1); await add(2);
    let n = 0;
    const q2 = new OfflineQueue(await (async () => { const s = new MemoryStore(); for (const i of await q.items()) await s.put(i); return s; })(),
      async (i) => (n++ === 0 ? { type: "rejected", error: "credit limit" } : srv.send(i)));
    expect(await q2.flush(U, { force: true })).toEqual({ sent: 1, failed: 1, waiting: 0 });
  });

  it("only the logged-in person's items are sent; a signed-out answer keeps them waiting", async () => {
    const { q, srv, add } = setup();
    await add(1, U); await add(2, U2);
    srv.set("signed_out");
    await q.flush(U, { force: true });
    const a = (await q.items())[0];
    expect([a.status, a.error]).toEqual(["waiting", "signed_out"]);
    srv.set("up");
    await q.flush(U, { force: true });
    expect(srv.calls).toEqual([key(1), key(1)]);
    expect(countItems(await q.items(), U2)).toEqual({ waiting: 1, failed: 0, sent: 0 });
    await q.flush(U2, { force: true });
    expect(countItems(await q.items())).toEqual({ waiting: 0, failed: 0, sent: 2 });
  });

  it("the same key saved twice is one item (double tap)", async () => {
    const { q } = setup();
    await q.add({ key: key(1), kind: "payment", userId: U, branchId: B, payload: { a: 1 }, summary: "x" });
    await q.add({ key: key(1), kind: "payment", userId: U, branchId: B, payload: { a: 2 }, summary: "y" });
    const items = await q.items();
    expect(items.length).toBe(1);
    expect(items[0].payload).toEqual({ a: 1 });
    await expect(q.add({ key: "nope", kind: "payment", userId: U, branchId: B, payload: {}, summary: "" })).rejects.toThrow();
  });

  it("an item left 'sending' by a closed app waits again; sent items are cleared after a while", async () => {
    const { q, store, add, clock } = setup();
    const i = await add(1);
    await store.put({ ...i, status: "sending" });
    expect(await q.recover()).toBe(1);
    expect((await q.items())[0].status).toBe("waiting");
    await q.flush(U, { force: true });
    clock.add(1000);
    expect(await q.pruneSent(5000)).toBe(0);
    clock.add(5000);
    expect(await q.pruneSent(5000)).toBe(1);
    expect(await q.items()).toEqual([]);
  });

  it("does not run two syncs at once and does not send the same item twice in parallel", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const calls: string[] = [];
    const q = new OfflineQueue(new MemoryStore(), async (i) => { calls.push(i.key); await gate; return { type: "ok", result: {} }; });
    await q.add({ key: key(1), kind: "counter_sale", userId: U, branchId: B, payload: {}, summary: "" });
    const a = q.flush(U, { force: true });
    expect(await q.flush(U, { force: true })).toEqual({ sent: 0, failed: 0, waiting: 0 });
    expect(await q.sendNow(key(1))).toBeNull();
    expect(await q.discard(key(1))).toBe(false); // never while sending
    release();
    await a;
    expect(calls).toEqual([key(1)]);
    expect(await q.discard(key(1))).toBe(true);
  });

  it("tells listeners about changes", async () => {
    const { q, add } = setup();
    let n = 0;
    const off = q.onChange(() => { n++; });
    await add(1);
    off();
    await add(2);
    expect(n).toBe(1);
  });

  it("waits longer after each network failure, at most five minutes", () => {
    expect([0, 1, 2, 3].map(backoffMs)).toEqual([0, 5000, 10000, 20000]);
    expect(backoffMs(30)).toBe(300000);
  });
});

describe("offline payloads", () => {
  const sale = { branch_id: B, lines: [{ product_id: P, bags: 3, unit_price_minor: 2500 }], customer_id: null, method: "cash", reference: null, paid_minor: null, terms_days: 0 };

  it("accepts a normal sale and keeps money and bags as integers", () => {
    const r = parseSale(sale);
    expect(r.ok && r.value.lines[0]).toEqual({ product_id: P, bags: 3, unit_price_minor: 2500 });
  });

  it("refuses broken sales", () => {
    expect(parseSale({ ...sale, lines: [] }).ok).toBe(false);
    expect(parseSale({ ...sale, lines: [{ product_id: P, bags: 1.5 }] }).ok).toBe(false);
    expect(parseSale({ ...sale, lines: [{ product_id: P, bags: 2, unit_price_minor: 12.5 }] }).ok).toBe(false);
    expect(parseSale({ ...sale, method: "credit" }).ok).toBe(false); // walk-in on credit
    expect(parseSale({ ...sale, method: "bitcoin" }).ok).toBe(false);
    expect(parseSale({ ...sale, terms_days: 9 }).ok).toBe(false);
    expect(parseSale({ ...sale, branch_id: "x" }).ok).toBe(false);
  });

  it("a walk-in always pays everything; a named customer may pay part", () => {
    const w = parseSale({ ...sale, paid_minor: 100 });
    expect(w.ok && w.value.paid_minor).toBeNull();
    const c = parseSale({ ...sale, customer_id: U, paid_minor: 100, terms_days: 14, method: "evc_plus", reference: " AB1 " });
    expect(c.ok && [c.value.paid_minor, c.value.terms_days, c.value.reference]).toEqual([100, 14, "AB1"]);
  });

  it("checks payments", () => {
    const p = { customer_id: U, amount_minor: 1500, method: "cash", invoice_id: null, reference: null, paid_on: "2026-12-01" };
    expect(parsePayment(p).ok).toBe(true);
    expect(parsePayment({ ...p, amount_minor: 0 }).ok).toBe(false);
    expect(parsePayment({ ...p, amount_minor: 10.5 }).ok).toBe(false);
    expect(parsePayment({ ...p, paid_on: "1 Dec" }).ok).toBe(false);
    expect(parsePayment({ ...p, invoice_id: "x" }).ok).toBe(false);
  });

  it("only database rule errors are final; anything else is tried again", () => {
    expect(isFinalDbError("P0001")).toBe(true);
    expect(isFinalDbError("42501")).toBe(true);
    expect(isFinalDbError("23505")).toBe(true);
    expect(isFinalDbError("")).toBe(false);
    expect(isFinalDbError("57014")).toBe(false); // statement timeout
    expect(isFinalDbError(undefined)).toBe(false);
  });
});
