"use client";
import { useState } from "react";
import { CreditNotice } from "@/components/CreditNotice";
import { QtyInput } from "@/components/QtyInput";
import type { CreditNumbers } from "@/lib/credit";
import { formatMinor, toMinor } from "@/lib/money";
import { customerPrice, tierHints, type CustomerList } from "@/lib/pricing";

type P = { id: string; name: string; price_minor: number; currency: string; available: number };
type Terms = Record<string, { credit: CreditNumbers; list: CustomerList; listName: string | null }>;

/** Customer, bags and prices of a new order. Prices follow the customer's price list and volume tiers
 *  (the database sets them again); the credit warning shows before the order is made. */
export function OrderLines({ products, customers, initialCustomer, terms, isOwner, labels }: {
  products: P[]; customers: { id: string; name: string; phone: string | null }[]; initialCustomer: string; terms: Terms; isOwner: boolean;
  labels: { customer: string; bags: string; available: string; total: string; credit: { warn: string; block: string; ownerOnly: string; letThrough: string; reason: string } };
}) {
  const [customer, setCustomer] = useState(initialCustomer);
  const [bags, setBags] = useState<Record<string, number>>({});
  const [price, setPrice] = useState<Record<string, string>>({});
  const term = customer ? terms[customer] : undefined;
  const list = term?.list ?? null;
  const listPrice = (p: P) => customerPrice(p.price_minor, list, p.id, bags[p.id] || 1);
  const unit = (p: P) => { const n = toMinor(price[p.id] ?? ""); return n !== null ? Math.min(n, listPrice(p)) : listPrice(p); };
  const total = products.reduce((a, p) => a + (bags[p.id] ?? 0) * unit(p), 0);
  const cur = products[0]?.currency ?? "USD";
  return (
    <>
      <div className="field">
        <label>{labels.customer}</label>
        <select name="customer_id" value={customer} onChange={(e) => setCustomer(e.target.value)} required>
          <option value="" disabled>—</option>
          {customers.map((x) => <option key={x.id} value={x.id}>{x.name}{x.phone ? ` · ${x.phone}` : ""}</option>)}
        </select>
        {term?.listName && <span className="small badge ok" style={{ marginTop: 4 }}>{term.listName}</span>}
      </div>
      <p className="muted small" style={{ margin: "0 0 6px" }}>Bags, then price per bag. Leave the price empty for the customer&apos;s price, or type a lower price to give a discount.</p>
      <table>
        <tbody>
          {products.map((p) => (
            <tr key={p.id}>
              <td>{p.name}<div className="muted small">{formatMinor(listPrice(p), p.currency)}
                {tierHints(p.price_minor, list, p.id).map((x) => <span key={x.min_bags}> · {x.min_bags}+: {formatMinor(x.price_minor, p.currency)}</span>)}
                {" "}· {labels.available}: {p.available}</div></td>
              <td style={{ width: 150 }}>
                <input type="hidden" name="product_id" value={p.id} />
                <QtyInput name={`bags_${p.id}`} label={labels.bags} max={100000} value={bags[p.id] ?? 0} onChange={(n) => setBags((b) => ({ ...b, [p.id]: n }))} />
              </td>
              <td style={{ width: 110 }}>
                <input name={`price_${p.id}`} inputMode="decimal" placeholder={(listPrice(p) / 100).toFixed(2)} value={price[p.id] ?? ""}
                  onChange={(e) => setPrice((x) => ({ ...x, [p.id]: e.target.value }))}
                  aria-label="Price per bag (lower = discount)" title="Price per bag. Leave empty for the customer's price; lower = discount." />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row between" style={{ margin: "10px 0" }}><b>{labels.total}</b><b>{formatMinor(total, cur)}</b></div>
      {term && <CreditNotice n={term.credit} extra={total} currency={cur} isOwner={isOwner} labels={labels.credit} />}
    </>
  );
}
