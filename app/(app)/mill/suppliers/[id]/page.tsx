import { SubmitButton } from "@/components/SubmitButton";
import { RequestKey } from "@/components/RequestKey";
import { notFound } from "next/navigation";
import { Flash, Money, Shell } from "@/components/Shell";
import { WaSend } from "@/components/WaSend";
import type { SP } from "@/lib/flash";
import { fmtDate , todayLocal } from "@/lib/format";
import { formatMinor } from "@/lib/money";
import { kg, label, millCtx } from "@/lib/mill";
import { signLink } from "@/lib/sign";
import { supabaseServer } from "@/lib/supabase/server";
import { paySupplier, setSupplierPrice } from "../../actions";

export default async function SupplierPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const c = await millCtx(["owner", "storekeeper", "gate_clerk"], "mill");
  const { me } = c;
  const { id } = await params;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const seeMoney = me.role === "owner" || me.role === "accountant";
  const [{ data: s }, { data: deliveries }, { data: payments }, { data: prices }, { data: materials }] = await Promise.all([
    sb.from("supplier_balances").select("*").eq("supplier_id", id).maybeSingle(),
    sb.from("deliveries").select("id, number, received_on, net_kg, moisture_pct, status, value_minor, currency, materials(name)")
      .eq("supplier_id", id).order("received_on", { ascending: false }).limit(100),
    seeMoney ? sb.from("supplier_payments").select("*").eq("supplier_id", id).order("paid_on", { ascending: false }) : Promise.resolve({ data: [] }),
    seeMoney ? sb.from("supplier_prices").select("material_id, price_per_kg_minor, currency, valid_from, materials(name)").eq("supplier_id", id).order("valid_from", { ascending: false }) : Promise.resolve({ data: [] }),
    sb.from("materials").select("id, name").eq("is_active", true).order("name"),
  ]);
  if (!s) notFound();
  const latest = new Map<string, { name: string; price: number; currency: string; from: string }>();
  for (const p of (prices ?? []) as unknown as { material_id: string; price_per_kg_minor: number; currency: string; valid_from: string; materials: { name: string } | null }[]) {
    if (!latest.has(p.material_id)) latest.set(p.material_id, { name: p.materials?.name ?? "", price: p.price_per_kg_minor, currency: p.currency, from: p.valid_from });
  }
  const statement = `Henix Feeds Nairobi - statement for ${s.name}\nDelivered: ${formatMinor(s.delivered_minor, s.currency)}\nPaid: ${formatMinor(s.paid_minor, s.currency)}\nWe owe you: ${formatMinor(s.owed_minor, s.currency)}\n\nAll your deliveries and payments (link works 30 days):\n${signLink("supplier", id, `/supplier/${id}`)}`;
  return (
    <Shell ctx={c} title={s.name} back="/mill/suppliers">
      <Flash sp={sp} />
      <p className="muted">{label(s.kind)}{s.location ? ` · ${s.location}` : ""}{s.phone ? ` · ${s.phone}` : ""}</p>
      {seeMoney && (
        <div className="kpis">
          <div className="kpi"><small>Delivered (accepted)</small><b><Money minor={s.delivered_minor} currency={s.currency} /></b></div>
          <div className="kpi"><small>Paid</small><b><Money minor={s.paid_minor} currency={s.currency} /></b></div>
          <div className="kpi"><small>We owe</small><b><Money minor={s.owed_minor} currency={s.currency} /></b></div>
        </div>
      )}

      <h2>Deliveries</h2>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>GRN</th><th>Date</th><th>Material</th><th className="right">Net</th><th>Moisture</th>{seeMoney && <th className="right">Value</th>}<th>Status</th></tr></thead>
          <tbody>
            {(deliveries ?? []).map((d) => (
              <tr key={d.id}>
                <td>{d.number}</td><td>{fmtDate(d.received_on)}</td><td>{(d.materials as unknown as { name: string } | null)?.name}</td>
                <td className="right">{kg(d.net_kg)}</td><td>{d.moisture_pct != null ? `${d.moisture_pct}%` : ""}</td>
                {seeMoney && <td className="right">{d.value_minor != null && <Money minor={d.value_minor} currency={d.currency ?? s.currency} />}</td>}
                <td><span className={`badge ${d.status === "accepted" ? "ok" : d.status === "pending" ? "warn" : ""}`}>{d.status}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!deliveries?.length && <p className="muted">No deliveries yet.</p>}
      </div>

      {seeMoney && (
        <>
          <h2>Payments</h2>
          <div className="card table-wrap">
            <table>
              <thead><tr><th>Number</th><th>Date</th><th>Method</th><th>Reference</th><th className="right">Amount</th></tr></thead>
              <tbody>
                {(payments ?? []).map((p) => (
                  <tr key={p.id}><td>{p.number}</td><td>{fmtDate(p.paid_on)}</td><td>{label(p.method)}</td><td>{p.reference}</td>
                    <td className="right"><Money minor={p.amount_minor} currency={p.currency} /></td></tr>
                ))}
              </tbody>
            </table>
            {!payments?.length && <p className="muted">No payments yet.</p>}
          </div>
          <h2>Agreed prices</h2>
          <div className="card">
            {latest.size ? <ul>{[...latest.values()].map((p) => <li key={p.name}>{p.name}: <b>{formatMinor(p.price, p.currency)}</b> per kg <span className="muted">since {fmtDate(p.from)}</span></li>)}</ul>
              : <p className="muted">No prices agreed yet. The price is also typed when a delivery is accepted.</p>}
            {me.role === "owner" && (
              <form action={setSupplierPrice} className="form-grid">
                <input type="hidden" name="supplier_id" value={id} />
                <div className="field"><label>Material</label><select name="material_id">{(materials ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>
                <div className="field"><label>Price per kg ({me.branch.currency})</label><input name="price" inputMode="decimal" required /></div>
                <SubmitButton className="btn secondary" style={{ alignSelf: "flex-end" }}>Save price</SubmitButton>
              </form>
            )}
          </div>
        </>
      )}

      {me.role === "owner" && (
        <div className="card">
          <h2>Record a payment</h2>
          <form action={paySupplier}>
            <RequestKey />
            <input type="hidden" name="supplier_id" value={id} />
            <div className="form-grid">
              <div className="field"><label>Amount ({me.branch.currency})</label><input name="amount" inputMode="decimal" required /></div>
              <div className="field"><label>Method</label><select name="method"><option value="mobile_money">M-Pesa / mobile money</option><option value="bank">Bank</option><option value="cash">Cash</option></select></div>
              <div className="field"><label>Reference</label><input name="reference" placeholder="M-Pesa code" /></div>
              <div className="field"><label>Date</label><input type="date" name="paid_on" defaultValue={todayLocal()} /></div>
            </div>
            <SubmitButton className="btn">Save payment</SubmitButton>
          </form>
        </div>
      )}
      {seeMoney && s.phone && <div className="card"><h2>Send statement on WhatsApp</h2><WaSend phone={s.phone} text={statement} /></div>}
    </Shell>
  );
}
