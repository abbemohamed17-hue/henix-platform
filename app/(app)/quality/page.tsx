import Link from "next/link";
import { Flash, Shell } from "@/components/Shell";
import { SubmitButton } from "@/components/SubmitButton";
import { one, type SP } from "@/lib/flash";
import { fmtDate } from "@/lib/format";
import { HOLD_LABEL } from "@/lib/lab";
import { AFLATOXIN_LIMIT_PPB, MOISTURE_LIMIT_PCT } from "@/lib/quality";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { setLimits } from "./actions";

type Hold = {
  id: string; status: string; reason: string; decision_note: string | null; created_at: string; decided_at: string | null;
  lot_id: string | null; delivery_id: string | null;
  finished_lots: { lot_no: string; products: { name: string } | null } | null;
  deliveries: { number: string | null; materials: { name: string } | null } | null;
};
type Lim = { id: string; name: string; qc_max_moisture_pct: number | null; qc_max_aflatoxin_ppb: number | null; qc_min_protein_pct: number | null };

// Lots and deliveries on hold, recent decisions, and the quality limits.
export default async function QualityPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper", "production_operator", "gate_clerk"] });
  const { me } = c;
  const sp = await searchParams;
  const tab = one(sp.tab) === "limits" ? "limits" : "hold";
  const sb = await supabaseServer();
  const holdSel = "id, status, reason, decision_note, created_at, decided_at, lot_id, delivery_id, finished_lots(lot_no, products(name)), deliveries(number, materials(name))";
  const [{ data: open }, { data: done }, { data: products }, { data: materials }] = await Promise.all([
    sb.from("qc_holds").select(holdSel).eq("branch_id", me.branch.id).eq("status", "on_hold").order("created_at"),
    sb.from("qc_holds").select(holdSel).eq("branch_id", me.branch.id).neq("status", "on_hold").order("decided_at", { ascending: false }).limit(20),
    tab === "limits" ? sb.from("products").select("id, name, qc_max_moisture_pct, qc_max_aflatoxin_ppb, qc_min_protein_pct").eq("is_active", true).order("name") : Promise.resolve({ data: [] }),
    tab === "limits" && me.branch.kind === "mill" ? sb.from("materials").select("id, name, qc_max_moisture_pct, qc_max_aflatoxin_ppb, qc_min_protein_pct").eq("is_active", true).order("name") : Promise.resolve({ data: [] }),
  ]);
  const what = (h: Hold) => h.lot_id
    ? <Link href={`/lots/${h.lot_id}`}>Lot {h.finished_lots?.lot_no ?? ""} · {h.finished_lots?.products?.name ?? ""}</Link>
    : <Link href={`/lots/intake/${h.delivery_id}`}>Delivery {h.deliveries?.number ?? ""} · {h.deliveries?.materials?.name ?? ""} (raw store)</Link>;
  const limitForm = (kind: "product" | "material", x: Lim) => (
    <form action={setLimits} className="row" key={x.id} style={{ alignItems: "flex-end", flexWrap: "wrap", padding: "8px 0", borderBottom: "1px solid var(--line, #e5e7eb)" }}>
      <input type="hidden" name="kind" value={kind} /><input type="hidden" name="id" value={x.id} />
      <b style={{ flex: "1 1 160px" }}>{x.name}</b>
      <div style={{ width: 110 }}><label className="small">Max moisture %</label><input name="max_moisture" inputMode="decimal" defaultValue={x.qc_max_moisture_pct ?? ""} disabled={me.role !== "owner"} /></div>
      <div style={{ width: 110 }}><label className="small">Max aflatoxin ppb</label><input name="max_aflatoxin" inputMode="decimal" defaultValue={x.qc_max_aflatoxin_ppb ?? ""} disabled={me.role !== "owner"} /></div>
      <div style={{ width: 110 }}><label className="small">Min protein %</label><input name="min_protein" inputMode="decimal" defaultValue={x.qc_min_protein_pct ?? ""} disabled={me.role !== "owner"} /></div>
      {me.role === "owner" && <SubmitButton className="btn small secondary">Save</SubmitButton>}
    </form>
  );
  return (
    <Shell ctx={c} title="Lab and on hold" back="/">
      <Flash sp={sp} />
      <div className="row" style={{ marginBottom: 12 }}>
        <Link className={`btn ${tab === "hold" ? "" : "secondary"}`} href="/quality">On hold</Link>
        <Link className={`btn ${tab === "limits" ? "" : "secondary"}`} href="/quality?tab=limits">Limits</Link>
      </div>
      {tab === "hold" ? (
        <>
          <p className="muted">A lot on hold cannot be sold, dispatched or used until the owner or storekeeper releases it with a reason, or rejects it. Enter lab results on the lot page (open it from Stock) or on the delivery.</p>
          <h2>On hold now ({(open ?? []).length})</h2>
          {(open ?? []).length === 0 ? <div className="notice ok">Nothing is on hold.</div> : ((open ?? []) as unknown as Hold[]).map((h) => (
            <div className="card" key={h.id}>
              <div className="row between"><b>{what(h)}</b><span className="badge warn">On hold</span></div>
              <div className="small">{h.reason}</div>
              <div className="small muted">Since {fmtDate(h.created_at)}</div>
            </div>
          ))}
          <h2>Recent decisions</h2>
          <div className="card">
            {(done ?? []).length === 0 ? <p className="muted small">None yet.</p> : (
              <ul className="small">{((done ?? []) as unknown as Hold[]).map((h) => (
                <li key={h.id}>{fmtDate(h.decided_at)} · {what(h)} · <b>{HOLD_LABEL[h.status]}</b>: {h.decision_note}</li>
              ))}</ul>
            )}
          </div>
        </>
      ) : (
        <>
          <p className="muted">A lab result outside a limit puts the lot or delivery on hold. Leave a box empty for no limit. Only the owner changes limits.</p>
          <h2>Finished products</h2>
          <div className="card">{((products ?? []) as Lim[]).map((p) => limitForm("product", p))}</div>
          {me.branch.kind === "mill" && (
            <>
              <h2>Raw materials</h2>
              <p className="small muted">Usual limits for maize in Kenya: aflatoxin {AFLATOXIN_LIMIT_PPB} ppb, moisture {MOISTURE_LIMIT_PCT}%.</p>
              <div className="card">{((materials ?? []) as Lim[]).map((m) => limitForm("material", m))}</div>
            </>
          )}
        </>
      )}
    </Shell>
  );
}
