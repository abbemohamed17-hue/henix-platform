import { SubmitButton } from "@/components/SubmitButton";
import { decideHold, placeHold, recordLab } from "@/app/(app)/quality/actions";
import { fmtDate } from "@/lib/format";
import { HOLD_LABEL } from "@/lib/lab";

export type LabRow = {
  id: string; tested_on: string; lab: string | null; protein_pct: number | null; moisture_pct: number | null;
  aflatoxin_ppb: number | null; fat_pct: number | null; fibre_pct: number | null; ash_pct: number | null;
  passed: boolean; failures: string[]; note: string | null;
};
export type HoldRow = { id: string; status: string; reason: string; decision_note: string | null; created_at: string; decided_at: string | null };

const v = (x: number | null, u: string) => (x === null || x === undefined ? "" : `${Number(x)}${u}`);

/** Enter a lab test of a lot or a delivery. */
export function LabForm({ lotId, deliveryId, backTo }: { lotId?: string; deliveryId?: string; backTo: string }) {
  const f = (name: string, label: string, ph: string) => (
    <div className="field" style={{ flex: "1 1 120px" }}><label>{label}</label><input name={name} inputMode="decimal" placeholder={ph} /></div>
  );
  return (
    <form action={recordLab} className="card">
      <h3 style={{ marginTop: 0 }}>Enter a lab result</h3>
      <input type="hidden" name="back" value={backTo} />
      {lotId && <input type="hidden" name="lot_id" value={lotId} />}
      {deliveryId && <input type="hidden" name="delivery_id" value={deliveryId} />}
      <div className="row" style={{ flexWrap: "wrap" }}>
        {f("protein", "Protein %", "18.0")}{f("moisture", "Moisture %", "12.5")}{f("aflatoxin", "Aflatoxin ppb", "4")}
        {f("fat", "Fat % (optional)", "")}{f("fibre", "Fibre % (optional)", "")}{f("ash", "Ash % (optional)", "")}
      </div>
      <div className="row" style={{ flexWrap: "wrap" }}>
        <div className="field" style={{ flex: "1 1 140px" }}><label>Test date</label><input type="date" name="tested_on" /></div>
        <div className="field" style={{ flex: "2 1 200px" }}><label>Laboratory (optional)</label><input name="lab" maxLength={120} placeholder="For example KEBS or own lab" /></div>
      </div>
      <div className="field"><label>Note (optional)</label><input name="note" maxLength={500} /></div>
      <SubmitButton className="btn block">Save lab result</SubmitButton>
      <p className="small muted">A value outside the limits puts it on hold at once. A wrong entry is corrected by entering a new test.</p>
    </form>
  );
}

export function LabTable({ rows }: { rows: LabRow[] }) {
  if (!rows.length) return <p className="muted small">No lab result yet.</p>;
  return (
    <div className="table-wrap"><table className="small">
      <thead><tr><th>Tested</th><th className="right">Protein</th><th className="right">Moisture</th><th className="right">Aflatoxin</th><th className="right">Fat</th><th className="right">Fibre</th><th className="right">Ash</th><th>Result</th></tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.id}><td>{fmtDate(r.tested_on)}{r.lab ? ` · ${r.lab}` : ""}</td>
          <td className="right">{v(r.protein_pct, "%")}</td><td className="right">{v(r.moisture_pct, "%")}</td><td className="right">{v(r.aflatoxin_ppb, " ppb")}</td>
          <td className="right">{v(r.fat_pct, "%")}</td><td className="right">{v(r.fibre_pct, "%")}</td><td className="right">{v(r.ash_pct, "%")}</td>
          <td>{r.passed ? <span className="badge ok">Within limits</span> : <span className="badge warn" title={r.failures.join("; ")}>Outside: {r.failures.join("; ")}</span>}</td></tr>
      ))}</tbody>
    </table></div>
  );
}

/** Hold state with release / reject for owner and storekeeper, or a "put on hold" form. */
export function HoldBox({ holds, canDecide, lotId, deliveryId, backTo }: {
  holds: HoldRow[]; canDecide: boolean; lotId?: string; deliveryId?: string; backTo: string;
}) {
  const open = holds.find((h) => h.status === "on_hold");
  const rejected = holds.find((h) => h.status === "rejected");
  return (
    <div className="card">
      {open ? (
        <>
          <div className="notice warn"><b>⚠ ON HOLD</b> since {fmtDate(open.created_at)}: {open.reason}. It cannot be sold or dispatched.</div>
          {canDecide && (
            <form action={decideHold}>
              <input type="hidden" name="back" value={backTo} /><input type="hidden" name="hold_id" value={open.id} />
              <div className="field"><label>Reason for your decision (required)</label><input name="reason" required minLength={3} maxLength={500} placeholder="For example: retest at KEBS within limits" /></div>
              <div className="row">
                <SubmitButton className="btn" name="decision" value="release">Release</SubmitButton>
                <SubmitButton className="btn secondary" name="decision" value="reject">Reject (never sell)</SubmitButton>
              </div>
            </form>
          )}
        </>
      ) : rejected ? (
        <div className="notice warn"><b>REJECTED</b> {fmtDate(rejected.decided_at)}: {rejected.decision_note}. It is never sold.</div>
      ) : (
        <>
          <div className="notice ok">Not on hold.</div>
          {canDecide && (
            <form action={placeHold} className="row" style={{ alignItems: "flex-end" }}>
              <input type="hidden" name="back" value={backTo} />
              {lotId && <input type="hidden" name="lot_id" value={lotId} />}
              {deliveryId && <input type="hidden" name="delivery_id" value={deliveryId} />}
              <div className="field" style={{ flex: 1, marginBottom: 0 }}><label>Put on hold because…</label><input name="reason" required minLength={3} maxLength={500} placeholder="Complaint, smell, wet bags" /></div>
              <SubmitButton className="btn secondary">Put on hold</SubmitButton>
            </form>
          )}
        </>
      )}
      {holds.length > 0 && (
        <details style={{ marginTop: 8 }}><summary className="small muted">Hold history ({holds.length})</summary>
          <ul className="small">{holds.map((h) => <li key={h.id}>{fmtDate(h.created_at)} · {HOLD_LABEL[h.status]} · {h.reason}{h.decision_note ? ` → ${h.decision_note}` : ""}</li>)}</ul>
        </details>
      )}
    </div>
  );
}
