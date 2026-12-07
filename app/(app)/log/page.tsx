import { Flash, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { addLog } from "../service/actions";

const CATS: [string, string][] = [
  ["production", "Production"], ["stock", "Stock / store"], ["sales", "Sales"], ["maintenance", "Machines / vehicles"],
  ["safety", "Safety / accident"], ["quality", "Quality"], ["people", "People"], ["other", "Other"],
];

/** Logbook: everyone writes what happened; managers read it in the morning. Entries cannot be changed. */
export default async function LogPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr", "mechanic"] });
  const { me } = c;
  const sp = await searchParams;
  const days = Math.min(Number(sp.days ?? 3) || 3, 31);
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const { data: rows } = await (await supabaseServer()).from("log_entries")
    .select("id, category, shift, body, written_at, staff(staff_no, full_name)")
    .eq("branch_id", me.branch.id).gte("written_at", since).order("written_at", { ascending: false });
  const byDay = new Map<string, typeof rows>();
  for (const r of rows ?? []) {
    const d = new Date(r.written_at).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short", timeZone: "Africa/Nairobi" });
    byDay.set(d, [...(byDay.get(d) ?? []), r]);
  }
  return (
    <Shell ctx={c} title="Logbook" back="/">
      <Flash sp={sp} />
      <form action={addLog} className="card">
        <p className="eyebrow">Write in the logbook</p>
        <h2>What happened?</h2>
        <div className="form-grid">
          <div className="field"><label>About</label><select name="category">{CATS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
          <div className="field"><label>Shift</label><select name="shift" defaultValue=""><option value="">—</option><option value="day">Day</option><option value="night">Night</option></select></div>
        </div>
        <div className="field"><textarea name="body" rows={3} required placeholder="e.g. Pellet mill 2 stopped 14:00–15:30, die changed. 40 bags Layers Mash produced on night shift." /></div>
        <button className="btn accent" type="submit">Save in logbook</button>
        <p className="small muted" style={{ marginBottom: 0 }}>Entries cannot be changed or deleted afterwards. Write a new one to correct.</p>
      </form>
      <div className="row" style={{ marginBottom: 10 }}>
        {[1, 3, 7, 31].map((d) => <a key={d} className={`chip ${d === days ? "on" : ""}`} href={`/log?days=${d}`}>{d === 1 ? "Today" : `${d} days`}</a>)}
      </div>
      {!rows?.length && <p className="muted">Nothing written in this period.</p>}
      {[...byDay.entries()].map(([day, list]) => (
        <div key={day} className="panel">
          <div className="panel-head"><b>{day}</b><span className="badge">{list!.length}</span></div>
          {list!.map((r) => {
            const st = r.staff as unknown as { staff_no: string; full_name: string } | null;
            return (
              <div key={r.id} className="attn">
                <span className="attn-tag" style={{ background: "var(--green-soft)", color: "var(--green)" }}>{CATS.find(([v]) => v === r.category)?.[1]}</span>
                <div className="attn-body"><span style={{ whiteSpace: "pre-wrap" }}>{r.body}</span>
                  <small>{new Date(r.written_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" })}{r.shift ? ` · ${r.shift} shift` : ""} · {st ? `${st.staff_no} ${st.full_name}` : ""}</small></div>
              </div>
            );
          })}
        </div>
      ))}
    </Shell>
  );
}
