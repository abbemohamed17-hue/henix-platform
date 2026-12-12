import { Flash, Shell } from "@/components/Shell";
import { SubmitButton } from "@/components/SubmitButton";
import { RequestKey } from "@/components/RequestKey";
import { one, type SP } from "@/lib/flash";
import { DEPARTMENTS, deptLabel } from "@/lib/log-departments";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { addLog } from "../service/actions";

/** Logbook: write under a department; read everything or only one branch / one department. Entries cannot be changed. */
export default async function LogPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr", "mechanic"] });
  const { me } = c;
  const sp = await searchParams;
  const many = me.branches.length > 1;
  const days = Math.min(Number(one(sp.days) || 3) || 3, 365);
  const branch = many ? one(sp.branch) || "all" : me.branch.id;
  const dept = one(sp.dept) || "all";
  const q = (one(sp.q) || "").trim().slice(0, 80);
  const since = new Date(Date.now() - days * 864e5).toISOString();

  let query = (await supabaseServer()).from("log_entries")
    .select("id, branch_id, category, shift, body, written_at, staff(staff_no, full_name)")
    .gte("written_at", since).order("written_at", { ascending: false }).limit(500);
  if (branch !== "all") query = query.eq("branch_id", branch);
  if (dept !== "all") query = dept === "machines" ? query.in("category", ["machines", "maintenance"]) : query.eq("category", dept);
  if (q) query = query.ilike("body", `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`);
  const { data: rows } = await query;

  const code = (id: string) => me.branches.find((b) => b.id === id)?.code ?? "";
  const byDay = new Map<string, NonNullable<typeof rows>>();
  for (const r of rows ?? []) {
    const d = new Date(r.written_at).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short", timeZone: "Africa/Nairobi" });
    byDay.set(d, [...(byDay.get(d) ?? []), r]);
  }
  const link = (p: Record<string, string | number>) => {
    const u = new URLSearchParams({ days: String(days), dept, ...(many ? { branch } : {}), ...(q ? { q } : {}) });
    for (const [k, v] of Object.entries(p)) u.set(k, String(v));
    return `/log?${u}#read`;
  };

  return (
    <Shell ctx={c} title="Logbook" back="/">
      <Flash sp={sp} />
      <div className="row" style={{ marginBottom: 10 }}>
        <a className="btn" href="#write">Write</a>
        <a className="btn secondary" href="#read">Read</a>
      </div>

      <form action={addLog} className="card" id="write">
        <RequestKey />
        <p className="eyebrow">Write in the logbook</p>
        <h2>What happened?</h2>
        <div className="form-grid">
          {many && <div className="field"><label>Branch</label>
            <select name="branch_id" defaultValue={me.branch.id}>{me.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>}
          <div className="field"><label>Department</label>
            <select name="category" required defaultValue="">
              <option value="" disabled>Choose department</option>
              {DEPARTMENTS.filter((d) => d.write).map((d) => <option key={d.v} value={d.v}>{d.l}</option>)}
            </select></div>
          <div className="field"><label>Shift</label><select name="shift" defaultValue=""><option value="">—</option><option value="day">Day</option><option value="night">Night</option></select></div>
        </div>
        <div className="field"><textarea name="body" rows={3} required maxLength={2000} placeholder="e.g. Pellet mill 2 stopped 14:00–15:30, die changed. 40 bags Layers Mash produced on night shift." /></div>
        <SubmitButton className="btn accent">Save in logbook</SubmitButton>
        <p className="small muted" style={{ marginBottom: 0 }}>Entries cannot be changed or deleted afterwards. Write a new one to correct.</p>
      </form>

      <form method="get" action="/log#read" className="card" id="read">
        <p className="eyebrow">Read the logbook</p>
        <div className="form-grid">
          {many && <div className="field"><label>Branch</label>
            <select name="branch" defaultValue={branch}><option value="all">All branches</option>{me.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>}
          <div className="field"><label>Department</label>
            <select name="dept" defaultValue={dept}><option value="all">All departments</option>
              {DEPARTMENTS.filter((d) => d.write).map((d) => <option key={d.v} value={d.v}>{d.l}</option>)}</select></div>
          <div className="field"><label>Period</label>
            <select name="days" defaultValue={String(days)}>
              {[[1, "Today"], [3, "3 days"], [7, "7 days"], [31, "31 days"], [365, "1 year"]].map(([d, l]) => <option key={d} value={d}>{l}</option>)}
            </select></div>
          <div className="field"><label>Search words</label><input name="q" defaultValue={q} placeholder="e.g. pellet, truck, bags" /></div>
        </div>
        <button className="btn" type="submit">Read</button>
      </form>

      <div className="shop-chips">
        <a className={`chip ${dept === "all" ? "on" : ""}`} href={link({ dept: "all" })}>All</a>
        {DEPARTMENTS.filter((d) => d.write).map((d) => <a key={d.v} className={`chip ${dept === d.v ? "on" : ""}`} href={link({ dept: d.v })}>{d.l}</a>)}
      </div>

      <p className="muted small">{rows?.length ?? 0} entries{many && branch === "all" ? " · all branches" : ""}{dept !== "all" ? ` · ${deptLabel(dept)}` : ""}{q ? ` · “${q}”` : ""}</p>
      {!rows?.length && <p className="muted">Nothing written for this choice.</p>}
      {[...byDay.entries()].map(([day, list]) => (
        <div key={day} className="panel">
          <div className="panel-head"><b>{day}</b><span className="badge">{list.length}</span></div>
          {list.map((r) => {
            const st = r.staff as unknown as { staff_no: string; full_name: string } | null;
            return (
              <div key={r.id} className="attn">
                <span className="attn-tag" style={{ background: "var(--green-soft)", color: "var(--green)" }}>{deptLabel(r.category)}</span>
                <div className="attn-body wrap"><span style={{ whiteSpace: "pre-wrap" }}>{r.body}</span>
                  <small>{many ? `${code(r.branch_id)} · ` : ""}{new Date(r.written_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" })}{r.shift ? ` · ${r.shift} shift` : ""}{st ? ` · ${st.staff_no} ${st.full_name}` : ""}</small></div>
              </div>
            );
          })}
        </div>
      ))}
    </Shell>
  );
}
