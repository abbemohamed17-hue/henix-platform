import { Flash, Shell } from "@/components/Shell";
import { SubmitButton } from "@/components/SubmitButton";
import { RequestKey } from "@/components/RequestKey";
import type { SP } from "@/lib/flash";
import { fmtDateTime } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { reportIssue } from "./actions";

export const CATEGORIES: [string, string][] = [
  ["machine", "Machine"], ["vehicle", "Vehicle / truck"], ["building", "Building, store, roof, door"],
  ["electrical", "Power, lights, wiring"], ["material", "Material fell / spilled / broke"], ["other", "Something else"],
];
const SEV: Record<string, string> = { low: "Low", medium: "Medium", high: "High, stops work" };

/** Service portal: anyone at the branch reports something broken, with what caused it. */
export default async function ServicePage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr", "mechanic"] });
  const { me } = c;
  const sb = await supabaseServer();
  const [{ data: machines }, { data: faults }] = await Promise.all([
    sb.from("machines").select("id, code, name").eq("branch_id", me.branch.id).eq("is_active", true).order("code"),
    sb.from("fault_reports").select("id, number, category, asset, description, cause, severity, status, reported_at, machines(code, name)")
      .eq("branch_id", me.branch.id).order("reported_at", { ascending: false }).limit(30),
  ]);
  return (
    <Shell ctx={c} title="Report a fault" back="/">
      <Flash sp={await searchParams} />
      <form action={reportIssue} className="card">
        <RequestKey />
        <p className="eyebrow">Something broken?</p>
        <h2>Tell the mechanics what happened</h2>
        <div className="form-grid">
          <div className="field"><label>What kind</label>
            <select name="category" defaultValue="machine">{CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
          {(machines ?? []).length > 0 && (
            <div className="field"><label>Machine (if it is one)</label>
              <select name="machine_id" defaultValue=""><option value="">— not a machine —</option>
                {(machines ?? []).map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name}</option>)}</select></div>
          )}
          <div className="field"><label>Which one / where</label><input name="asset" maxLength={200} placeholder="e.g. Truck KDA 123X, store 2 roof, 20 bags in aisle 3" /></div>
          <div className="field"><label>How bad</label>
            <select name="severity" defaultValue="medium">{Object.entries(SEV).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        </div>
        <div className="field"><label>What is broken</label><textarea name="description" rows={2} required maxLength={500} placeholder="e.g. Belt on the mixer is torn" /></div>
        <div className="field"><label>What caused it (comment)</label><textarea name="cause" rows={2} maxLength={500} placeholder="e.g. Forklift hit the pallet, bags fell and tore" /></div>
        <label className="check"><input type="checkbox" name="stops" /> The machine is stopped now</label>
        <SubmitButton className="btn accent">Send fault report</SubmitButton>
      </form>

      <div className="card">
        <h2>Reported here</h2>
        {!faults?.length && <p className="muted">Nothing reported yet.</p>}
        {(faults ?? []).map((f) => {
          const m = f.machines as unknown as { code: string; name: string } | null;
          return (
            <div key={f.id} className="attn">
              <span className={`attn-tag ${f.status === "closed" ? "" : f.severity === "high" ? "bad" : ""}`} style={f.status === "closed" ? { background: "var(--ok-bg)", color: "var(--ok-text)" } : undefined}>
                {f.status === "open" ? "Open" : f.status === "in_work" ? "In work" : "Fixed"}</span>
              <div className="attn-body wrap">
                <b>{f.number} · {m ? `${m.code} ${m.name}` : f.asset}</b>
                <small>{f.description}{f.cause ? ` · Cause: ${f.cause}` : ""}</small>
                <small>{CATEGORIES.find(([v]) => v === f.category)?.[1]} · {fmtDateTime(f.reported_at)}</small>
              </div>
            </div>
          );
        })}
      </div>
    </Shell>
  );
}
