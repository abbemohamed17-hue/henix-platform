import Link from "next/link";
import { notFound } from "next/navigation";
import { HoldBox, LabForm, LabTable, type HoldRow, type LabRow } from "@/components/Lab";
import { Flash, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { KIND_LABEL, recallMessage, type ComplaintKind } from "@/lib/lab";
import { waLink } from "@/lib/phone";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

type Recall = { customer_id: string; name: string; phone: string | null; location: string | null; bags: number; last_at: string; dispatches: string };

// One lot: stock left, lab results, hold, certificate, complaints and the recall list.
export default async function LotPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper", "sales_clerk", "production_operator"] });
  const { me } = c;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const sb = await supabaseServer();
  const { data: lot } = await sb.from("stock_by_lot").select("*").eq("lot_id", id).maybeSingle();
  if (!lot) notFound();
  const seller = ["owner", "storekeeper", "sales_clerk"].includes(me.role);
  const [{ data: product }, { data: results }, { data: holds }, recall, { data: complaints }] = await Promise.all([
    sb.from("products").select("name, qc_max_moisture_pct, qc_max_aflatoxin_ppb, qc_min_protein_pct").eq("id", lot.product_id).maybeSingle(),
    sb.from("lab_results").select("*").eq("lot_id", id).order("tested_on", { ascending: false }).order("created_at", { ascending: false }),
    sb.from("qc_holds").select("id, status, reason, decision_note, created_at, decided_at").eq("lot_id", id).order("created_at", { ascending: false }),
    seller ? sb.rpc("lot_recall", { p_lot: id }) : Promise.resolve({ data: [] }),
    seller ? sb.from("complaints").select("id, kind, status, note, created_at, customers(name)").eq("lot_id", id).order("created_at", { ascending: false })
      : Promise.resolve({ data: [] }),
  ]);
  const back = `/lots/${id}`;
  const rec = (recall.data ?? []) as Recall[];
  const lim = product ?? { qc_max_moisture_pct: null, qc_max_aflatoxin_ppb: null, qc_min_protein_pct: null };
  return (
    <Shell ctx={c} title={`Lot ${lot.lot_no}`} back={me.branch.kind === "mill" ? "/mill/stock" : "/stock"}>
      <Flash sp={await searchParams} />
      <div className="card">
        <h2 style={{ margin: 0 }}>{product?.name}</h2>
        <p className="muted">Lot <b>{lot.lot_no}</b>{lot.batch_no ? ` · batch ${lot.batch_no}` : ""} · received {fmtDate(lot.received_on)} · {lot.bags} of {lot.bags_initial} bags left</p>
        <p className="small muted">Limits: moisture max {lim.qc_max_moisture_pct ?? "–"}% · aflatoxin max {lim.qc_max_aflatoxin_ppb ?? "–"} ppb · protein min {lim.qc_min_protein_pct ?? "–"}%
          {me.role === "owner" && <> · <Link href="/quality?tab=limits">change</Link></>}</p>
        <div className="row">
          <a className="btn secondary" href={`/api/pdf/certificate/${id}`} target="_blank" rel="noreferrer">Certificate of analysis (PDF)</a>
          {me.role !== "sales_clerk" && <Link className="btn secondary" href={`/mill/trace?lot=${encodeURIComponent(lot.lot_no)}`}>Trace</Link>}
          {seller && <Link className="btn secondary" href={`/complaints?lot=${id}`}>Complaints</Link>}
        </div>
      </div>

      <h2>Hold</h2>
      <HoldBox holds={(holds ?? []) as HoldRow[]} canDecide={["owner", "storekeeper"].includes(me.role)} lotId={id} backTo={back} />

      <h2>Lab results</h2>
      <div className="card"><LabTable rows={(results ?? []) as LabRow[]} /></div>
      {["owner", "storekeeper", "production_operator"].includes(me.role) && <LabForm lotId={id} backTo={back} />}

      {seller && (
        <>
          <h2>Recall: who received this lot</h2>
          <div className="card">
            {rec.length === 0 ? <p className="muted small">No customer has received bags of this lot.</p> : (
              <>
                <p className="small muted">{rec.length} customer{rec.length === 1 ? "" : "s"}, {rec.reduce((a, r) => a + r.bags, 0)} bags. Tap to send each one a WhatsApp message.</p>
                {rec.map((r) => (
                  <div key={r.customer_id} className="row between" style={{ padding: "8px 0", borderBottom: "1px solid var(--line, #e5e7eb)" }}>
                    <div style={{ flex: 1 }}>
                      <Link href={`/customers/${r.customer_id}`}><b>{r.name}</b></Link>
                      <div className="small muted">{r.bags} bags · {r.phone ?? "no phone"}{r.location ? ` · ${r.location}` : ""} · last {fmtDateTime(r.last_at)} · {r.dispatches}</div>
                    </div>
                    {r.phone && (
                      <a className="btn wa small" target="_blank" rel="noreferrer"
                        href={waLink(r.phone, recallMessage({ customer: r.name, product: product?.name ?? "", lotNo: lot.lot_no, bags: r.bags, branch: me.branch.name }))}>WhatsApp</a>
                    )}
                  </div>
                ))}
              </>
            )}
          </div>

          <h2>Complaints about this lot</h2>
          <div className="card">
            {(complaints ?? []).length === 0 ? <p className="muted small">None.</p> : (
              <ul className="small">{((complaints ?? []) as unknown as { id: string; kind: ComplaintKind; status: string; note: string; created_at: string; customers: { name: string } | null }[]).map((x) => (
                <li key={x.id}>{fmtDate(x.created_at)} · {x.customers?.name} · {KIND_LABEL[x.kind]} · <b>{x.status}</b> · {x.note}</li>
              ))}</ul>
            )}
          </div>
        </>
      )}
    </Shell>
  );
}
