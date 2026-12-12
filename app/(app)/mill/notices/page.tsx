import { Notices } from "@/components/Factory";
import { Icon } from "@/components/Icon";
import { Flash, Shell } from "@/components/Shell";
import { StaffNoField } from "@/components/StaffNoField";
import { boardNotices } from "@/lib/board";
import { type SP } from "@/lib/flash";
import { millCtx } from "@/lib/mill";
import { supabaseServer } from "@/lib/supabase/server";
import { endLockout, endMessage, postMessage, startLockout } from "./actions";

const BOARD = ["owner", "storekeeper", "production_operator", "hr", "mechanic"] as const;

/** Post important messages with a validity period; lock an area or a machine while people work on it. */
export default async function NoticesPage({ searchParams }: { searchParams: SP }) {
  const c = await millCtx([...BOARD]);
  const sp = await searchParams;
  const sb = await supabaseServer();
  const [{ messages, lockouts }, { data: mach }] = await Promise.all([
    boardNotices(sb, c.me.branch.id),
    sb.from("machines").select("id, code, name, area").eq("branch_id", c.me.branch.id).eq("is_active", true).order("code"),
  ]);
  const areas = [...new Set((mach ?? []).map((m) => m.area).filter(Boolean))] as string[];

  return (
    <Shell ctx={c} title="Messages & lockouts" back="/">
      <Flash sp={sp} />
      <Notices messages={messages} lockouts={lockouts} />

      <form action={postMessage} className="card">
        <p className="eyebrow">Important message</p>
        <h2>Tell everyone</h2>
        <div className="field"><label>Title</label><input name="title" required maxLength={120} placeholder="e.g. Wear dust masks in the mixer room" /></div>
        <div className="field"><label>More (optional)</label><textarea name="body" rows={2} maxLength={600} /></div>
        <div className="form-grid">
          <div className="field"><label>How important</label>
            <select name="level" defaultValue="info"><option value="info">Information</option><option value="warning">Warning</option><option value="urgent">Urgent</option></select></div>
          <div className="field"><label>Show for</label>
            <select name="days" defaultValue="7">{[[1, "Today"], [3, "3 days"], [7, "1 week"], [14, "2 weeks"], [31, "1 month"]].map(([d, l]) => <option key={d} value={d}>{l}</option>)}</select></div>
        </div>
        <button className="btn accent" type="submit">Post message</button>
      </form>

      {messages.length > 0 && (
        <div className="card">
          <p className="eyebrow">Showing now</p>
          {messages.map((m) => (
            <form key={m.id} action={endMessage} className="reg-row">
              <input type="hidden" name="id" value={m.id} />
              <span><b>{m.title}</b> <small className="muted">to {m.valid_to}</small></span>
              <button className="btn secondary" type="submit">Take down</button>
            </form>
          ))}
        </div>
      )}

      <form action={startLockout} className="card" id="lock">
        <p className="eyebrow">Lockout</p>
        <h2>Lock an area or a machine</h2>
        <p className="muted small" style={{ marginTop: 0 }}>Before cleaning, repair or service. Power off and padlock first. The person who holds the lock gives their staff number.</p>
        <div className="form-grid">
          <div className="field"><label>Machine (optional)</label>
            <select name="machine_id" defaultValue=""><option value="">— no single machine —</option>
              {(mach ?? []).map((m) => <option key={m.id} value={m.id}>{m.code} {m.name}{m.area ? ` (${m.area})` : ""}</option>)}</select></div>
          <div className="field"><label>Area</label><input name="area" list="areas" maxLength={80} placeholder="e.g. Mixer room" />
            <datalist id="areas">{areas.map((a) => <option key={a} value={a} />)}</datalist></div>
          <div className="field"><label>Risk</label>
            <select name="risk" defaultValue="medium"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></div>
          <div className="field"><label>Expected to take</label>
            <select name="hours" defaultValue="2"><option value="0">Not known</option>{[1, 2, 4, 8, 24, 48].map((h) => <option key={h} value={h}>{h} hour{h > 1 ? "s" : ""}</option>)}</select></div>
        </div>
        <div className="field"><label>Why</label><input name="reason" required maxLength={300} placeholder="e.g. Die change on pellet mill" /></div>
        <StaffNoField label="Staff number of who holds the lock" />
        <button className="btn accent" type="submit">Lock</button>
      </form>

      {lockouts.length > 0 && (
        <div className="card">
          <p className="eyebrow">Remove a lock</p>
          {lockouts.map((l) => (
            <form key={l.id} action={endLockout} className="reg-row">
              <input type="hidden" name="id" value={l.id} />
              <span className="ii"><Icon name="lock" size={14} /> <b>{l.area}</b> · {l.reason}</span>
              <input name="staff_no" required placeholder="Staff no." style={{ maxWidth: 120 }} />
              <button className="btn secondary" type="submit">Remove</button>
            </form>
          ))}
        </div>
      )}
    </Shell>
  );
}
