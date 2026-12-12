import type { Metadata } from "next";
import { BrandColors, Logo } from "@/components/Shell";
import { branchBrand } from "@/lib/company-server";
import { HENIX_BRAND } from "@/lib/company";
import { one, type SP } from "@/lib/flash";
import { fmtDate , todayLocal } from "@/lib/format";
import { formatMinor } from "@/lib/money";
import { verifyDoc } from "@/lib/sign";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { announceDelivery } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Henix supplier statement", robots: { index: false, follow: false } };

// Supplier statement from a signed, expiring WhatsApp link: one supplier's own deliveries, payments and balance.
// No login. Never shows other suppliers, stock, recipes or Henix's own prices to customers.
export default async function SupplierStatement({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const { id } = await params;
  const sp = await searchParams;
  const ok = verifyDoc("supplier", id, one(sp.exp) || null, one(sp.sig) || null);
  // the supplier's own company: its brand, and only its materials in the delivery form
  const admin = ok ? supabaseAdmin() : null;
  const { data: sup } = admin ? await admin.from("suppliers").select("branch_id, branches(name, company_id)").eq("id", id).maybeSingle() : { data: null };
  const supBranch = (sup?.branches ?? null) as { name: string; company_id: string } | null;
  const brand = admin && sup ? await branchBrand(admin, sup.branch_id) : HENIX_BRAND;
  const H = brand.short_name;
  const header = <header className="header"><BrandColors brand={brand} /><div className="header-row"><div><Logo brand={brand} /><div className="branch">{supBranch?.name ?? "Nairobi"}</div></div></div></header>;
  if (!ok) return (<>{header}<main style={{ maxWidth: 560 }}><div className="card"><div className="notice warn">This link has expired. Ask {H} for a new statement.</div></div></main></>);
  if (!admin) return null;
  const [{ data: s }, { data: deliveries }, { data: payments }, { data: materials }, { data: notices }] = await Promise.all([
    admin.from("supplier_balances").select("name, currency, delivered_minor, paid_minor, owed_minor").eq("supplier_id", id).maybeSingle(),
    admin.from("deliveries").select("number, received_on, net_kg, status, value_minor, currency, materials(name)").eq("supplier_id", id)
      .neq("status", "pending").order("received_on", { ascending: false }).limit(50),
    admin.from("supplier_payments").select("number, paid_on, amount_minor, currency, method").eq("supplier_id", id).order("paid_on", { ascending: false }).limit(50),
    admin.from("materials").select("id, name").eq("is_active", true).eq("company_id", supBranch?.company_id ?? "00000000-0000-0000-0000-000000000000").order("name"),
    admin.from("supplier_notices").select("id, expected_on, bags, qty_kg, vehicle_plate, status, materials(name)").eq("supplier_id", id)
      .order("created_at", { ascending: false }).limit(10),
  ]);
  const today = todayLocal();
  if (!s) return (<>{header}<main style={{ maxWidth: 560 }}><div className="card"><div className="notice warn">Statement not found.</div></div></main></>);
  return (<>{header}<main style={{ maxWidth: 640 }}>
    <div className="card">
      <h1 style={{ fontSize: "1.2rem" }}>Statement for {s.name}</h1>
      <p className="muted">{brand.name}, {supBranch?.name ?? "Nairobi"} · {fmtDate(new Date().toISOString())}</p>
      <div className="kpis">
        <div className="kpi"><small>Delivered (accepted)</small><b>{formatMinor(s.delivered_minor, s.currency)}</b></div>
        <div className="kpi"><small>Paid to you</small><b>{formatMinor(s.paid_minor, s.currency)}</b></div>
        <div className="kpi"><small>{H} owes you</small><b>{formatMinor(s.owed_minor, s.currency)}</b></div>
      </div>
    </div>
    {one(sp.ok) && <div className="notice ok">{one(sp.ok)}</div>}
    {one(sp.err) && <div className="notice warn">{one(sp.err)}</div>}
    <h2>Announce a delivery</h2>
    <form action={announceDelivery} className="card">
      <input type="hidden" name="supplier_id" value={id} /><input type="hidden" name="exp" value={one(sp.exp)} /><input type="hidden" name="sig" value={one(sp.sig)} />
      <p className="muted">Tell {H} what you are bringing. The gate counts and weighs it on arrival.</p>
      <div className="form-grid">
        <div className="field"><label>What</label><select name="material_id" required>{(materials ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>
        <div className="field"><label>Bags</label><input name="bags" inputMode="numeric" placeholder="500" /></div>
        <div className="field"><label>Or kg</label><input name="kg" inputMode="numeric" placeholder="25000" /></div>
        <div className="field"><label>Arriving on</label><input type="date" name="expected_on" defaultValue={today} /></div>
        <div className="field"><label>Truck plate</label><input name="plate" placeholder="KDA 123X" /></div>
        <div className="field"><label>Driver phone</label><input name="driver_phone" inputMode="tel" /></div>
        <div className="field" style={{ gridColumn: "1 / -1" }}><label>Note (optional)</label><input name="note" /></div>
      </div>
      <button className="btn" type="submit">Send to {H}</button>
    </form>
    {!!notices?.length && (<div className="card table-wrap"><table>
      <thead><tr><th>Arriving</th><th>What</th><th className="right">Quantity</th><th>Truck</th><th>Status</th></tr></thead>
      <tbody>{notices.map((n) => (
        <tr key={n.id}><td>{fmtDate(n.expected_on)}</td><td>{(n.materials as unknown as { name: string } | null)?.name}</td>
          <td className="right">{n.bags ? `${n.bags} bags` : ""}{n.bags && n.qty_kg ? " · " : ""}{n.qty_kg ? `${Number(n.qty_kg).toLocaleString("en-US")} kg` : ""}</td>
          <td>{n.vehicle_plate}</td><td>{n.status}</td></tr>
      ))}</tbody>
    </table></div>)}
    <h2>Your deliveries</h2>
    <div className="card table-wrap"><table>
      <thead><tr><th>GRN</th><th>Date</th><th>Material</th><th className="right">Net kg</th><th>Status</th><th className="right">Value</th></tr></thead>
      <tbody>{(deliveries ?? []).map((d) => (
        <tr key={d.number}><td>{d.number}</td><td>{fmtDate(d.received_on)}</td><td>{(d.materials as unknown as { name: string } | null)?.name}</td>
          <td className="right">{Number(d.net_kg).toLocaleString("en-US")}</td><td>{d.status}</td>
          <td className="right">{d.value_minor != null ? formatMinor(d.value_minor, d.currency ?? s.currency) : ""}</td></tr>
      ))}</tbody>
    </table></div>
    <h2>Payments to you</h2>
    <div className="card table-wrap"><table>
      <thead><tr><th>No.</th><th>Date</th><th>How</th><th className="right">Amount</th></tr></thead>
      <tbody>{(payments ?? []).map((p) => (
        <tr key={p.number}><td>{p.number}</td><td>{fmtDate(p.paid_on)}</td><td>{String(p.method).replace("_", " ")}</td><td className="right">{formatMinor(p.amount_minor, p.currency)}</td></tr>
      ))}</tbody>
    </table>{!payments?.length && <p className="muted">No payments yet.</p>}</div>
    <p className="muted small">Questions about this statement? Reply to the WhatsApp message from {H}.</p>
  </main></>);
}
