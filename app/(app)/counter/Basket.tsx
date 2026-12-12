"use client";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ProductArt } from "@/components/ProductArt";
import { QtyInput } from "@/components/QtyInput";
import { toMinor } from "@/lib/money";
import { CreditNotice } from "@/components/CreditNotice";
import { customerPrice } from "@/lib/pricing";
import type { CreditNumbers } from "@/lib/credit";
import type { CustomerList } from "@/lib/pricing";
import { methodLabel, needsReference } from "@/lib/payments";
import { getQueue, newKey } from "@/lib/offline-client";
import { clock, fill, useOnline } from "@/components/offline/useQueue";

type P = { id: string; name: string; kg: number; price_minor: number; currency: string; available: number; stockWord: string; low: boolean };
type L = Record<string, string>;

/** Fill {name} placeholders in a label pattern that the server translated. */
const fill = (s: string | undefined, vars: Record<string, string>) =>
  Object.entries(vars).reduce((a, [k, v]) => a.replaceAll(`{${k}}`, v), s ?? "");

const fmt = (minor: number, cur: string) =>
  `${cur === "USD" ? "$" : cur + " "}${Math.floor(minor / 100).toLocaleString("en-US")}.${String(minor % 100).padStart(2, "0")}`;

/** Product tiles + basket. A typed price can only lower the list price (discount); the database checks it again.
 *  Every sale is first saved on the phone (offline queue) with its key, then sent at once when there is a
 *  connection. No connection, a slow one, or an ended login: it stays on the phone and is sent by itself
 *  later, exactly once (the database keeps the key). */
export function Basket({ products, customers, labels, terms = {}, isOwner = false, creditLabels, methods, branchId, userId, syncedAt, offline }: {
  products: P[]; customers: { id: string; name: string }[]; labels: L;
  terms?: Record<string, { credit: CreditNumbers; list: CustomerList; listName: string | null }>; isOwner?: boolean;
  creditLabels: { warn: string; block: string; ownerOnly: string; letThrough: string; reason: string }; methods: string[];
  branchId: string; userId: string; syncedAt: number; offline: Record<string, string>;
}) {
  const [bags, setBags] = useState<Record<string, number>>({});
  const [price, setPrice] = useState<Record<string, string>>({}); // typed price per bag (discount), as text
  const [customer, setCustomer] = useState("");
  const term = customer ? terms[customer] : undefined;
  // the customer's price (price list + volume tier), the same rule as the database
  const listPrice = (p: P) => customerPrice(p.price_minor, term?.list ?? null, p.id, bags[p.id] ?? 1);
  const unit = (p: P) => {
    const v = price[p.id];
    const lp = listPrice(p);
    if (v === undefined || v.trim() === "") return lp;
    const n = toMinor(v); // integer maths on the text, never float cents
    return n !== null ? Math.min(n, lp) : lp;
  };
  const [requestKey, setRequestKey] = useState(() => newKey()); // one key per basket: a double tap sells once
  const router = useRouter();
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: "ok" | "warn"; text: string } | null>(null);
  const [stale, setStale] = useState(false); // prices and stock are from an older copy of the page
  useEffect(() => {
    const check = () => setStale(!navigator.onLine || Date.now() - syncedAt > 10 * 60 * 1000);
    check();
    const id = window.setInterval(check, 30000);
    window.addEventListener("online", check); window.addEventListener("offline", check);
    return () => { window.clearInterval(id); window.removeEventListener("online", check); window.removeEventListener("offline", check); };
  }, [syncedAt]);
  const [method, setMethod] = useState("cash");
  const [paid, setPaid] = useState(""); // part payment: empty = pays everything
  const lines = products.filter((p) => (bags[p.id] ?? 0) > 0);
  const total = useMemo(() => lines.reduce((a, p) => a + unit(p) * bags[p.id], 0), [lines, bags, price, customer]); // eslint-disable-line react-hooks/exhaustive-deps
  const paidMinor = toMinor(paid);
  // the part that goes on the customer's balance: all of it on credit, the rest of a part payment
  const onCredit = !customer ? 0 : method === "credit" ? total : paid.trim() && paidMinor !== null && paidMinor < total ? total - paidMinor : 0;
  const cur = products[0]?.currency ?? "USD";
  const set = (id: string, n: number) => setBags((b) => ({ ...b, [id]: Math.max(0, Math.floor(n || 0)) }));

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy || lines.length === 0) return;
    const f = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
    if (customer && method !== "credit" && paid.trim() && paidMinor === null) { setNote({ kind: "warn", text: "Write the amount paid now, for example 50.00" }); return; }
    const bagCount = lines.reduce((a, p) => a + bags[p.id], 0);
    const who = customers.find((c) => c.id === customer)?.name ?? labels.walk_in;
    const payload = {
      branch_id: branchId,
      lines: lines.map((p) => ({ product_id: p.id, bags: bags[p.id], unit_price_minor: unit(p) })),
      customer_id: customer || null, method, reference: String(f.get("reference") ?? "").trim() || null,
      paid_minor: customer && method !== "credit" && paid.trim() ? paidMinor : null,
      terms_days: Number(f.get("terms_days") ?? 0) || 0,
      credit_override: f.get("credit_override") === "1", override_reason: String(f.get("override_reason") ?? "").trim() || null,
    };
    setBusy(true);
    setNote(null);
    const q = getQueue();
    try {
      // saved on the phone first: whatever happens to the connection now, the sale is not lost
      await q.add({ key: requestKey, kind: "counter_sale", userId, branchId, payload,
        summary: `${who} · ${bagCount} ${labels.bags} · ${fmt(total, cur)} · ${method === "credit" ? labels.credit : labels[method] ?? methodLabel(method)}` });
      const out = navigator.onLine ? await q.sendNow(requestKey) : null;
      if (out?.type === "ok") {
        router.push(`/counter?done=${String(out.result.order_id)}`);
        return;
      }
      if (out?.type === "rejected") {
        // the person sees the reason now and can change the basket: nothing to keep on the phone
        await q.discard(requestKey);
        setNote({ kind: "warn", text: out.error });
        setBusy(false);
        return;
      }
      // offline, slow or logged out: it stays on the phone and is sent by itself later
      setNote({ kind: "ok", text: out === null ? offline.saved_sale : out.type === "signed_out" ? offline.saved_login : offline.saved_slow });
      setBags({}); setPrice({}); setPaid(""); setCustomer(""); setMethod("cash");
      setRequestKey(newKey());
    } catch {
      setNote({ kind: "warn", text: "This phone could not save the sale. Try again." });
    }
    setBusy(false);
  };

  return (
    <form onSubmit={submit}>
      {stale && <div className="notice warn" role="status">{fill(offline.stale, { time: clock(syncedAt) })}</div>}
      {note && <div className={`notice ${note.kind}`} role={note.kind === "warn" ? "alert" : "status"}>{note.text}</div>}
      <div className="tiles">
        {products.map((p) => (
          <button key={p.id} type="button" className="tile" style={{ textAlign: "left", cursor: "pointer", opacity: p.available > 0 ? 1 : 0.5 }}
            onClick={() => set(p.id, (bags[p.id] ?? 0) + 1)} disabled={p.available <= 0}>
            <ProductArt name={p.name} kg={p.kg} size={56} />
            <span>{p.name}</span>
            <span className="small muted">{fmt(listPrice(p), p.currency)} · <span className={p.low ? "badge warn" : ""}>{p.stockWord}</span></span>
            {(bags[p.id] ?? 0) > 0 && <span className="big">× {bags[p.id]}</span>}
          </button>
        ))}
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <h2>{labels.basket}</h2>
        {lines.length === 0 && <p className="muted">{labels.empty}</p>}
        {lines.map((p) => (
          <div key={p.id} className="row between" style={{ marginBottom: 8 }}>
            <div style={{ flex: 1 }}>{p.name}
              <div className="small muted">{fmt(unit(p) * bags[p.id], cur)}{unit(p) < listPrice(p) && <> · {fill(labels.discount, { amount: fmt((listPrice(p) - unit(p)) * bags[p.id], cur) })}</>}</div>
              <label className="small" style={{ marginTop: 4 }}>{fill(labels.price_per_bag, { list: term?.listName ?? labels.list ?? "list", price: fmt(listPrice(p), cur) })}
                <input inputMode="decimal" style={{ maxWidth: 140, minHeight: 36 }} value={price[p.id] ?? (listPrice(p) / 100).toFixed(2)}
                  onChange={(e) => setPrice((x) => ({ ...x, [p.id]: e.target.value }))} /></label>
            </div>
            <QtyInput value={bags[p.id]} onChange={(x) => set(p.id, x)} label={labels.bags} max={Math.max(p.available, 1)} quick />
          </div>
        ))}
        <div className="row between" style={{ fontSize: "1.2rem", margin: "10px 0" }}><b>{labels.total}</b><b>{fmt(total, cur)}</b></div>

        <input type="hidden" name="request_id" value={requestKey} />
        <input type="hidden" name="lines" value={JSON.stringify(lines.map((p) => ({ product_id: p.id, bags: bags[p.id], unit_price_minor: unit(p) })))} />
        <div className="form-grid">
          <div className="field"><label>{labels.customer}</label>
            <select name="customer_id" value={customer} onChange={(e) => { setCustomer(e.target.value); if (!e.target.value && method === "credit") setMethod("cash"); }}>
              <option value="">{labels.walk_in}</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></div>
          <div className="field"><label>{labels.method}</label>
            <select name="method" value={method} onChange={(e) => setMethod(e.target.value)}>
              {methods.map((m) => <option key={m} value={m}>{labels[m] ?? methodLabel(m)}</option>)}
              {customer && <option value="credit">{labels.credit}</option>}
            </select></div>
          {customer && method !== "credit" && (
            <div className="field"><label>{fill(labels.paid_now, { cur })}</label>
              <input name="paid" inputMode="decimal" value={paid} onChange={(e) => setPaid(e.target.value)} placeholder={(total / 100).toFixed(2)} />
              {(() => { const p = toMinor(paid); return paid.trim() && p !== null && p < total
                ? <span className="small badge warn">{fill(labels.left_to_pay, { amount: fmt(total - p, cur) })}</span> : null; })()}
            </div>
          )}
          {customer && (method === "credit" || (() => { const p = toMinor(paid); return paid.trim() !== "" && p !== null && p < total; })()) && (
            <div className="field"><label>{labels.pay_within}</label>
              <select name="terms_days" defaultValue="7">
                <option value="0">{labels.on_spot}</option>
                <option value="7">{labels.d7}</option>
                <option value="14">{labels.d14}</option>
                <option value="30">{labels.d30}</option>
              </select></div>
          )}
          {method !== "cash" && method !== "credit" && (
            <div className="field"><label>{labels.reference}</label>
              <input name="reference" maxLength={60} autoCapitalize="characters" required={needsReference(method)}
                placeholder={needsReference(method) ? labels.sms_code : ""} /></div>
          )}
        </div>
        {term && <CreditNotice n={term.credit} extra={onCredit} currency={cur} isOwner={isOwner} labels={creditLabels} />}
        <button type="submit" className="btn accent block" disabled={lines.length === 0 || busy} aria-busy={busy}>
          {busy ? labels.selling : `${labels.post} · ${fmt(total, cur)}`}{!online && !busy ? " · offline" : ""}</button>
      </div>
    </form>
  );
}
