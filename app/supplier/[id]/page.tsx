import type { Metadata } from "next";
import { Logo } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { fmtDate } from "@/lib/format";
import { formatMinor } from "@/lib/money";
import { verifyDoc } from "@/lib/sign";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Henix supplier statement", robots: { index: false, follow: false } };

// Supplier statement from a signed, expiring WhatsApp link: one supplier's own deliveries, payments and balance.
// No login. Never shows other suppliers, stock, recipes or Henix's own prices to customers.
export default async function SupplierStatement({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const { id } = await params;
  const sp = await searchParams;
  const ok = verifyDoc("supplier", id, one(sp.exp) || null, one(sp.sig) || null);
  const header = <header className="header"><div className="header-row"><div><Logo /><div className="branch">Ngong</div></div></div></header>;
  if (!ok) return (<>{header}<main style={{ maxWidth: 560 }}><div className="card"><div className="notice warn">This link has expired. Ask Henix for a new statement.</div></div></main></>);
  const admin = supabaseAdmin();
  const [{ data: s }, { data: deliveries }, { data: payments }] = await Promise.all([
    admin.from("supplier_balances").select("name, currency, delivered_minor, paid_minor, owed_minor").eq("supplier_id", id).maybeSingle(),
    admin.from("deliveries").select("number, received_on, net_kg, status, value_minor, currency, materials(name)").eq("supplier_id", id)
      .neq("status", "pending").order("received_on", { ascending: false }).limit(50),
    admin.from("supplier_payments").select("number, paid_on, amount_minor, currency, method").eq("supplier_id", id).order("paid_on", { ascending: false }).limit(50),
  ]);
  if (!s) return (<>{header}<main style={{ maxWidth: 560 }}><div className="card"><div className="notice warn">Statement not found.</div></div></main></>);
  return (<>{header}<main style={{ maxWidth: 640 }}>
    <div className="card">
      <h1 style={{ fontSize: "1.2rem" }}>Statement for {s.name}</h1>
      <p className="muted">Henix Feeds, Ngong · {fmtDate(new Date().toISOString())}</p>
      <div className="kpis">
        <div className="kpi"><small>Delivered (accepted)</small><b>{formatMinor(s.delivered_minor, s.currency)}</b></div>
        <div className="kpi"><small>Paid to you</small><b>{formatMinor(s.paid_minor, s.currency)}</b></div>
        <div className="kpi"><small>Henix owes you</small><b>{formatMinor(s.owed_minor, s.currency)}</b></div>
      </div>
    </div>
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
    <p className="muted small">Questions about this statement? Reply to the WhatsApp message from Henix.</p>
  </main></>);
}
