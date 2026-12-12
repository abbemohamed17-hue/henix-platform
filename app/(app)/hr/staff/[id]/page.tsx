import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Flash, Money, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { fmtDate , todayLocal } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { requestLeave, setSalary, uploadDoc } from "../../actions";

const KINDS = [["contract", "Contract"], ["id", "ID / passport copy"], ["certificate", "Certificate"], ["other", "Other"]] as const;

// One person's HR record: agreed salary, leave, attendance, pay, documents. Owner and HR only.
export default async function HrStaffPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "hr"] });
  if (c.me.branch.hr_enabled === false) redirect("/");
  const { me } = c;
  const { id } = await params;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const since = todayLocal(new Date(Date.now() - 30 * 864e5));
  const { data: s0 } = await sb.from("staff").select("branch_id").eq("id", id).maybeSingle();
  const sBranch = s0?.branch_id ?? me.branch.id;
  const { data: sbr } = await sb.from("branches").select("currency").eq("id", sBranch).maybeSingle();
  const [{ data: s }, { data: sal }, { data: balances }, { data: requests }, { data: types }, { data: att }, { data: pay }, { data: docs }] = await Promise.all([
    sb.from("staff").select("*").eq("id", id).maybeSingle(),
    sb.from("salaries").select("*").eq("staff_id", id).order("valid_from", { ascending: false }),
    sb.from("leave_balances").select("*").eq("staff_id", id),
    sb.from("leave_requests").select("id, from_date, to_date, days, status, leave_types(name)").eq("staff_id", id).order("from_date", { ascending: false }).limit(10),
    sb.from("leave_types").select("id, name").eq("branch_id", sBranch).eq("is_active", true).order("name"),
    sb.from("attendance").select("date, status").eq("staff_id", id).gte("date", since),
    sb.from("salary_payments").select("id, number, period_from, period_to, net_minor, currency, paid_on").eq("staff_id", id).order("paid_on", { ascending: false }).limit(12),
    sb.from("staff_documents").select("*").eq("staff_id", id).order("created_at", { ascending: false }),
  ]);
  if (!s) notFound();
  const count = (st: string) => (att ?? []).filter((a) => a.status === st).length;
  const today = todayLocal();
  return (
    <Shell ctx={c} title={`${s.staff_no} · ${s.full_name}`} back="/hr">
      <Flash sp={sp} />
      <p className="muted">{s.title ?? ""}{s.phone ? ` · ${s.phone}` : ""}{s.started_on ? ` · started ${fmtDate(s.started_on)}` : ""} · <a href={`/staff/${s.id}`}>Edit details</a></p>

      <div className="kpis">
        <div className="kpi"><small>Agreed pay</small><b>{sal?.[0] ? <><Money minor={sal[0].amount_minor} currency={sal[0].currency} /> / {sal[0].period}</> : "not set"}</b></div>
        <div className="kpi"><small>Last 30 days</small><b>{count("present")} present</b><small>{count("late")} late · {count("absent")} absent</small></div>
        {(balances ?? []).map((b) => <div className="kpi" key={b.leave_type_id}><small>{b.leave_type}</small><b>{Number(b.days_left)} days left</b></div>)}
      </div>

      <h2>Agreed salary</h2>
      <form action={setSalary} className="card grid2">
        <input type="hidden" name="staff_id" value={s.id} />
        <div><label>Amount ({sbr?.currency ?? me.branch.currency})</label><input name="amount" inputMode="decimal" required /></div>
        <div><label>Per</label><select name="period"><option value="month">Month</option><option value="week">Week</option><option value="day">Day</option></select></div>
        <div><label>From date</label><input type="date" name="valid_from" defaultValue={today} /></div>
        <button className="btn secondary" type="submit" style={{ alignSelf: "flex-end" }}>Save new salary</button>
      </form>
      {(sal?.length ?? 0) > 1 && <p className="muted small">Earlier: {sal!.slice(1).map((x) => `${fmtDate(x.valid_from)} ${(x.amount_minor / 100).toFixed(2)} ${x.currency}`).join(" · ")}</p>}

      <h2>Leave</h2>
      <form action={requestLeave} className="card grid2">
        <input type="hidden" name="staff_id" value={s.id} /><input type="hidden" name="back" value={`/hr/staff/${s.id}`} />
        <div><label>Type</label><select name="leave_type_id">{(types ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
        <div><label>Reason</label><input name="reason" /></div>
        <div><label>From</label><input type="date" name="from" required /></div>
        <div><label>To</label><input type="date" name="to" /></div>
        <button className="btn secondary" type="submit">Add leave request</button>
      </form>
      <div className="card"><ul className="plain">{(requests ?? []).map((r) => (
        <li key={r.id}>{(r.leave_types as unknown as { name: string } | null)?.name} · {fmtDate(r.from_date)}{r.to_date !== r.from_date ? ` – ${fmtDate(r.to_date)}` : ""} · {Number(r.days)} days · <span className={`badge ${r.status === "approved" ? "ok" : r.status === "requested" ? "warn" : ""}`}>{r.status}</span></li>
      ))}</ul>{!requests?.length && <p className="muted">No leave this year.</p>}</div>

      <h2>Payslips</h2>
      <div className="card"><ul className="plain">{(pay ?? []).map((p) => (
        <li key={p.id}><a href={`/api/payslip/${p.id}`} target="_blank">{p.number}</a> · {fmtDate(p.period_from)} – {fmtDate(p.period_to)} · net <Money minor={p.net_minor} currency={p.currency} /></li>
      ))}</ul>{!pay?.length && <p className="muted">No pay recorded. Record pay on the <Link href="/hr/pay">Pay</Link> screen.</p>}</div>

      <h2>Documents</h2>
      <div className="card">
        <ul className="plain">{(docs ?? []).map((d) => (
          <li key={d.id}>{d.storage_path ? <a href={`/hr/doc/${d.id}`} target="_blank">{d.title}</a> : d.title} · {KINDS.find((k) => k[0] === d.kind)?.[1]}
            {d.valid_until ? <span className={`badge ${d.valid_until < today ? "warn" : ""}`}> valid until {fmtDate(d.valid_until)}</span> : null}</li>
        ))}</ul>
        {!docs?.length && <p className="muted">No documents yet.</p>}
        <form action={uploadDoc} className="grid2" style={{ marginTop: 8 }}>
          <input type="hidden" name="staff_id" value={s.id} />
          <div><label>Kind</label><select name="kind">{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
          <div><label>Title</label><input name="title" placeholder="e.g. Contract 2026" /></div>
          <div><label>Valid until (optional)</label><input type="date" name="valid_until" /></div>
          <div><label>File (photo or PDF, max 4 MB)</label><input type="file" name="file" accept="image/*,application/pdf" required /></div>
          <button className="btn secondary" type="submit">Upload</button>
        </form>
      </div>
    </Shell>
  );
}
