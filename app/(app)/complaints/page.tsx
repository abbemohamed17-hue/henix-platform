import Link from "next/link";
import { Flash, Shell } from "@/components/Shell";
import { SubmitButton } from "@/components/SubmitButton";
import { one, type SP } from "@/lib/flash";
import { fmtDate } from "@/lib/format";
import { COMPLAINT_KINDS, KIND_LABEL, type ComplaintKind } from "@/lib/lab";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { addComplaint, setComplaintStatus } from "./actions";

type Row = {
  id: string; kind: ComplaintKind; note: string; status: string; source: string; resolution: string | null; created_at: string;
  lot_id: string | null; customer_id: string;
  customers: { name: string; phone: string | null } | null; products: { name: string } | null; finished_lots: { lot_no: string } | null;
};
type Got = { lot_id: string; bags: number; finished_lots: { lot_no: string; product_id: string; products: { name: string } | null } | null };

const uuid = (s: string) => (/^[0-9a-f-]{36}$/i.test(s) ? s : "");

export default async function ComplaintsPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper", "sales_clerk"] });
  const { me } = c;
  const sp = await searchParams;
  const show = one(sp.show) === "closed" ? "closed" : one(sp.show) === "all" ? "all" : "open";
  const lot = uuid(one(sp.lot));
  const customer = uuid(one(sp.customer));
  const sb = await supabaseServer();

  let q = sb.from("complaints").select("id, kind, note, status, source, resolution, created_at, lot_id, customer_id, customers(name, phone), products(name), finished_lots(lot_no)")
    .eq("branch_id", me.branch.id).order("created_at", { ascending: false }).limit(200);
  if (lot) q = q.eq("lot_id", lot);
  else if (show === "open") q = q.neq("status", "closed");
  else if (show === "closed") q = q.eq("status", "closed");
  const [{ data: rows }, { data: customers }, { data: got }, { data: products }] = await Promise.all([
    q,
    sb.from("customers").select("id, name, phone").eq("branch_id", me.branch.id).eq("is_active", true).order("name").limit(1000),
    customer ? sb.from("dispatch_lines").select("lot_id, bags, finished_lots(lot_no, product_id, products(name)), dispatches!inner(orders!inner(customer_id))")
      .eq("dispatches.orders.customer_id", customer).limit(500) : Promise.resolve({ data: [] }),
    sb.from("products").select("id, name").eq("is_active", true).order("name"),
  ]);
  // one row per lot the customer received
  const lots = new Map<string, { lot_no: string; product: string; bags: number }>();
  for (const g of (got ?? []) as unknown as Got[]) {
    const x = lots.get(g.lot_id) ?? { lot_no: g.finished_lots?.lot_no ?? "", product: g.finished_lots?.products?.name ?? "", bags: 0 };
    x.bags += g.bags;
    lots.set(g.lot_id, x);
  }
  const list = (rows ?? []) as unknown as Row[];
  const who = (customers ?? []).find((x) => x.id === customer);
  return (
    <Shell ctx={c} title="Complaints" back="/">
      <Flash sp={sp} />
      <div className="card" id="new">
        <h2 style={{ marginTop: 0 }}>New complaint</h2>
        <form className="row" style={{ alignItems: "flex-end" }}>
          <div className="field" style={{ flex: 1, marginBottom: 0 }}><label>Customer</label>
            <select name="customer" defaultValue={customer} required>
              <option value="">Choose…</option>
              {(customers ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}{x.phone ? ` · ${x.phone}` : ""}</option>)}
            </select></div>
          <button className="btn secondary" type="submit">Next</button>
        </form>
        {who && (
          <form action={addComplaint} style={{ marginTop: 12 }}>
            <input type="hidden" name="customer_id" value={who.id} />
            <div className="field"><label>Lot received by {who.name}</label>
              <select name="lot_id" defaultValue={lot}>
                <option value="">Not sure / no lot (choose the product below)</option>
                {[...lots.entries()].map(([id, l]) => <option key={id} value={id}>{l.lot_no} · {l.product} · {l.bags} bags</option>)}
              </select>
              {lots.size === 0 && <small className="muted">This customer has received no bags yet.</small>}</div>
            <div className="field"><label>Product (only if no lot chosen)</label>
              <select name="product_id" defaultValue=""><option value="">–</option>{(products ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
            <div className="field"><label>Kind</label>
              <select name="kind" required defaultValue="quality">{COMPLAINT_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></div>
            <div className="field"><label>What is wrong</label><textarea name="note" required minLength={3} maxLength={1000} rows={3} /></div>
            <SubmitButton className="btn block">Register complaint</SubmitButton>
          </form>
        )}
      </div>

      <div className="row" style={{ margin: "12px 0" }}>
        {(["open", "closed", "all"] as const).map((s) => (
          <Link key={s} className={`btn small ${show === s && !lot ? "" : "secondary"}`} href={`/complaints?show=${s}`}>{s === "open" ? "Open" : s === "closed" ? "Closed" : "All"}</Link>
        ))}
        {lot && <span className="badge">One lot only</span>}
      </div>
      {list.length === 0 ? <p className="muted">No complaints.</p> : list.map((x) => (
        <div className="card" key={x.id}>
          <div className="row between">
            <b><Link href={`/customers/${x.customer_id}`}>{x.customers?.name}</Link></b>
            <span className={`badge ${x.status === "closed" ? "ok" : "warn"}`}>{x.status}</span>
          </div>
          <div className="small">{KIND_LABEL[x.kind]} · {x.products?.name}{x.lot_id ? <> · lot <Link href={`/lots/${x.lot_id}`}>{x.finished_lots?.lot_no}</Link></> : ""}</div>
          <p style={{ margin: "6px 0" }}>{x.note}</p>
          <div className="small muted">{fmtDate(x.created_at)}{x.source === "customer" ? " · sent by the customer from their page" : ""}{x.resolution ? ` · ${x.resolution}` : ""}</div>
          {x.status !== "closed" && (
            <form action={setComplaintStatus} className="row" style={{ alignItems: "flex-end", marginTop: 8 }}>
              <input type="hidden" name="id" value={x.id} />
              <div className="field" style={{ flex: 1, marginBottom: 0 }}><label className="small">Note (needed to close)</label><input name="note" maxLength={1000} placeholder="Replaced 2 bags" /></div>
              {x.status === "open" && <SubmitButton className="btn small secondary" name="status" value="investigating">Investigating</SubmitButton>}
              <SubmitButton className="btn small" name="status" value="closed">Close</SubmitButton>
            </form>
          )}
        </div>
      ))}
    </Shell>
  );
}
