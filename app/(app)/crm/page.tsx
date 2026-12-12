import Link from "next/link";
import { Flash, Money, Shell } from "@/components/Shell";
import { SubmitButton } from "@/components/SubmitButton";
import { callList, callReasons, SOURCES, STAGES, todaysMessages, type CrmRow, type MessageKey } from "@/lib/crm";
import { one, type SP } from "@/lib/flash";
import { fmtDate, todayLocal } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { createLead, setStage, setTarget } from "./actions";
import { CrmCustomerRow } from "./Row";

const TABS = [
  ["today", "📨 Today's messages"],
  ["call", "📞 Call today"],
  ["leads", "🎯 Leads"],
  ["owe", "💰 Owe money"],
  ["quiet", "💤 Not bought lately"],
  ["sales", "📈 Sales & targets"],
  ["all", "👥 All customers"],
] as const;
type Tab = (typeof TABS)[number][0];
const QUIET_DAYS = [7, 14, 30, 60];
type Quote = { customer_id: string; number: string; valid_until: string; status: string; issued_on: string; quote_views?: { open_count: number } | { open_count: number }[] | null };
type Result = { staff_id: string | null; staff_name: string | null; sales_minor: number; orders: number; new_customers: number; target_minor: number | null };

/** CRM: customers, leads, sales results and the messages the system prepared for today. */
export default async function CrmPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "sales_clerk"] });
  const { me } = c;
  const sp = await searchParams;
  const tab: Tab = TABS.find(([k]) => k === one(sp.tab))?.[0] ?? "today";
  const quietDays = QUIET_DAYS.includes(Number(one(sp.days))) ? Number(one(sp.days)) : 14;
  const q = one(sp.q).trim().toLowerCase();
  const stageFilter = STAGES.find((s) => s.key === one(sp.stage))?.key;
  const today = todayLocal();
  const month = /^\d{4}-\d{2}$/.test(one(sp.month)) ? one(sp.month) : today.slice(0, 7);
  const b = me.branch.id;
  const sb = await supabaseServer();
  const quoteQuery = sb.from("quotes").select("customer_id, number, valid_until, status, issued_on, quote_views(open_count)").eq("branch_id", b);
  const [{ data }, { data: quotes }, res, staffRes] = await Promise.all([
    sb.from("customer_crm").select("*").eq("branch_id", b).order("name").limit(3000),
    tab === "sales"
      ? quoteQuery.gte("issued_on", `${month}-01`).lte("issued_on", `${month}-31`).limit(2000)
      : quoteQuery.eq("status", "open").gte("valid_until", today).limit(2000),
    tab === "sales" ? sb.rpc("crm_sales_results", { p_branch: b, p_month: `${month}-01` }) : Promise.resolve({ data: null }),
    tab === "sales" && me.role === "owner"
      ? sb.from("staff_names").select("id, full_name").eq("branch_id", b).order("full_name")
      : Promise.resolve({ data: null }),
  ]);
  const rows = (data ?? []) as CrmRow[];
  const qs = (quotes ?? []) as unknown as Quote[];
  const branch = me.branch.name;
  const cur = me.branch.currency;
  const custs = rows.filter((r) => r.stage === "customer");

  const queue = todaysMessages(rows, tab === "sales" ? [] : qs.map((x) => ({ ...x, opened: [x.quote_views ?? []].flat().some((v) => Number(v.open_count) > 0) })), today);
  const calls = callList(custs, today);
  const owe = rows.filter((r) => Number(r.open_minor) > 0)
    .sort((x, y) => Number(y.overdue_minor) - Number(x.overdue_minor) || Number(y.open_minor) - Number(x.open_minor));
  const quiet = custs.filter((r) => r.orders_count === 0 || (r.days_since_last_order ?? 0) >= quietDays)
    .sort((x, y) => (y.days_since_last_order ?? 99999) - (x.days_since_last_order ?? 99999));
  const leads = rows.filter((r) => r.stage !== "customer");
  const overdueTotal = rows.reduce((s, r) => s + Number(r.overdue_minor), 0);
  const backTo = `/crm?tab=${tab}${tab === "quiet" ? `&days=${quietDays}` : ""}`;
  const match = (r: CrmRow) => !q || `${r.name} ${r.company ?? ""} ${r.phone ?? ""} ${r.email ?? ""} ${r.location ?? ""}`.toLowerCase().includes(q);

  let list: { r: CrmRow; why: string[]; wa: MessageKey }[] = [];
  if (tab === "today") list = queue.map((x) => ({ r: x.r, why: [x.why], wa: x.key }));
  else if (tab === "call") list = calls.map(({ r, reasons }) => ({
    r, why: reasons.map((x) => x.text),
    wa: reasons[0].kind === "overdue" ? "payment" : reasons[0].kind === "first_order" ? "welcome" : reasons[0].kind === "follow_up" ? "follow_up" : "reorder",
  }));
  else if (tab === "owe") list = owe.map((r) => ({ r, why: [Number(r.overdue_minor) > 0 ? `Past due since ${fmtDate(r.oldest_due_on)}` : "Open, not yet due"], wa: "payment" }));
  else if (tab === "quiet") list = quiet.map((r) => ({ r, why: [r.orders_count === 0 ? "Never ordered" : `No order for ${r.days_since_last_order} days`], wa: r.orders_count === 0 ? "welcome" : "quiet" }));
  else if (tab === "all") list = rows.filter((r) => (stageFilter ? r.stage === stageFilter : r.stage !== "lost"))
    .map((r) => ({ r, why: callReasons(r, today).map((x) => x.text), wa: r.orders_count ? "reorder" : "welcome" }));
  list = list.filter(({ r }) => match(r));
  const isList = tab !== "leads" && tab !== "sales";

  return (
    <Shell ctx={c} title="CRM" back="/">
      <Flash sp={sp} />
      <div className="tiles" style={{ marginBottom: 14 }}>
        <Link className="tile" href="/crm?tab=today"><small>Messages ready</small><span className="big">{queue.length}</span></Link>
        <Link className="tile" href="/crm?tab=call"><small>Call today</small><span className="big">{calls.length}</span></Link>
        <Link className="tile" href="/crm?tab=leads"><small>Open leads</small><span className="big">{leads.filter((r) => r.stage !== "lost").length}</span></Link>
        <Link className="tile" href="/crm?tab=owe"><small>Past due</small><span className="big" style={overdueTotal ? { color: "#7A3E06" } : undefined}><Money minor={overdueTotal} currency={cur} /></span></Link>
        <Link className="tile" href="/crm?tab=quiet&days=30"><small>Quiet 30+ days</small><span className="big">{custs.filter((r) => r.orders_count > 0 && (r.days_since_last_order ?? 0) >= 30).length}</span></Link>
      </div>

      <div className="row" style={{ marginBottom: 10, flexWrap: "wrap", gap: 6 }}>
        {TABS.map(([k, label]) => (
          <Link key={k} href={`/crm?tab=${k}`} className={`btn small ${tab === k ? "" : "secondary"}`}>{label}</Link>
        ))}
      </div>

      {tab !== "sales" && (
        <form className="row" style={{ marginBottom: 12, gap: 8, flexWrap: "wrap" }}>
          <input type="hidden" name="tab" value={tab} />
          {tab === "quiet" && (
            <select name="days" defaultValue={String(quietDays)}>
              {QUIET_DAYS.map((d) => <option key={d} value={d}>No order for {d}+ days</option>)}
            </select>
          )}
          {tab === "all" && (
            <select name="stage" defaultValue={stageFilter ?? ""}>
              <option value="">All except lost</option>
              {STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          )}
          <input name="q" defaultValue={q} placeholder="Search name, company, phone, email, place" style={{ flex: 1, minWidth: 160 }} />
          <button className="btn small secondary" type="submit">Show</button>
        </form>
      )}

      {tab === "today" && <p className="muted small">The system prepares these every day: payment reminders, quotes about to end, customers due to reorder, thanks after a first order, and messages for new and interested leads. Open one, check the text and press Send. A sent message is noted on the customer and leaves this list.</p>}
      {tab === "call" && <p className="muted small">Customers due to reorder (from their own order rhythm), reminders you set, money past due and new customers who never ordered.</p>}

      {tab === "leads" && <Leads rows={leads.filter(match)} today={today} />}
      {tab === "sales" && <Sales month={month} rows={rows} quotes={qs} results={(res.data ?? []) as Result[]}
        staff={(staffRes.data ?? []) as { id: string; full_name: string }[]} owner={me.role === "owner"} cur={cur} />}

      {isList && list.length === 0 && (
        <div className="card muted">{tab === "today" ? "Nothing to send today. 👍" : tab === "call" ? "Nobody to call today. 👍" : "No customers here."}</div>
      )}
      {isList && list.slice(0, 300).map(({ r, why, wa }) => (
        <CrmCustomerRow key={r.customer_id} r={r} why={why} wa={wa} branch={branch} backTo={backTo} openMessage={tab === "today"} />
      ))}
    </Shell>
  );
}

const daysSince = (iso: string | null, today: string) =>
  iso ? Math.max(0, Math.round((Date.parse(today) - Date.parse(iso.slice(0, 10))) / 86_400_000)) : null;

/** Lead board: one column per stage, add a lead, move it with one tap. */
function Leads({ rows, today }: { rows: CrmRow[]; today: string }) {
  const cols = STAGES.filter((s) => s.key !== "customer");
  return (
    <>
      <details className="card" open={rows.length === 0}>
        <summary><b>+ Add a lead</b> (a possible customer)</summary>
        <form action={createLead} className="form-grid" style={{ marginTop: 10 }}>
          <div className="field"><label>Name</label><input name="name" required maxLength={120} /></div>
          <div className="field"><label>Company / farm</label><input name="company" maxLength={120} /></div>
          <div className="field"><label>Phone / WhatsApp</label><input name="phone" inputMode="tel" /></div>
          <div className="field"><label>Email</label><input name="email" type="email" /></div>
          <div className="field"><label>Place</label><input name="location" /></div>
          <div className="field"><label>Where from</label>
            <select name="source" defaultValue=""><option value="">—</option>{Object.entries(SOURCES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div className="field"><label>Stage</label>
            <select name="stage" defaultValue="lead">{STAGES.slice(0, 3).map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select></div>
          <div className="field"><label>Note</label><input name="note" maxLength={1000} placeholder="e.g. 2,000 layers, buys from another mill" /></div>
          <SubmitButton className="btn">Add lead</SubmitButton>
        </form>
      </details>
      <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))" }}>
        {cols.map((col) => {
          const items = rows.filter((r) => r.stage === col.key);
          return (
            <div key={col.key} className="card" style={{ padding: 10 }}>
              <h3 style={{ margin: 0 }}>{col.label} <span className="muted small">({items.length})</span></h3>
              <div className="muted small" style={{ marginBottom: 8 }}>{col.hint}</div>
              {items.length === 0 && <div className="muted small">—</div>}
              {items.map((r) => (
                <div key={r.customer_id} style={{ borderTop: "1px solid #e5e7e3", padding: "8px 0" }}>
                  <Link href={`/customers/${r.customer_id}`}><b>{r.name}</b></Link>
                  {r.company && <div className="small">{r.company}</div>}
                  <div className="small muted">
                    {[r.phone, r.source ? SOURCES[r.source] ?? r.source : null,
                      daysSince(r.stage_changed_at, today) != null ? `${daysSince(r.stage_changed_at, today)} days here` : null,
                      r.lost_reason].filter(Boolean).join(" · ")}
                  </div>
                  <div className="row" style={{ gap: 4, marginTop: 6, flexWrap: "wrap" }}>
                    {STAGES.filter((s) => s.key !== col.key && s.key !== "customer" && s.key !== "lost").map((s) => (
                      <form key={s.key} action={setStage}>
                        <input type="hidden" name="customer_id" value={r.customer_id} />
                        <input type="hidden" name="stage" value={s.key} />
                        <input type="hidden" name="back" value="/crm?tab=leads" />
                        <button className="btn small secondary" type="submit">→ {s.label}</button>
                      </form>
                    ))}
                    <Link className="btn small" href={`/quotes?new=1&customer=${r.customer_id}`}>Quote</Link>
                    <Link className="btn small" href={`/customers/${r.customer_id}`}>Message</Link>
                  </div>
                  {col.key !== "lost" && (
                    <details style={{ marginTop: 4 }}>
                      <summary className="small muted">Mark as lost</summary>
                      <form action={setStage} className="row" style={{ gap: 4, marginTop: 4 }}>
                        <input type="hidden" name="customer_id" value={r.customer_id} />
                        <input type="hidden" name="stage" value="lost" />
                        <input type="hidden" name="back" value="/crm?tab=leads" />
                        <input name="lost_reason" placeholder="Why? e.g. price, too far" maxLength={300} style={{ flex: 1 }} />
                        <button className="btn small secondary" type="submit">Lost</button>
                      </form>
                    </details>
                  )}
                </div>
              ))}
            </div>
          );
        })}
      </div>
      <p className="muted small">A lead becomes a customer by itself with its first order.</p>
    </>
  );
}

/** Sales this month against the target, per salesperson; quotes won and lost; leads by stage. */
function Sales({ month, rows, quotes, results, staff, owner, cur }: {
  month: string; rows: CrmRow[]; quotes: Quote[]; results: Result[]; staff: { id: string; full_name: string }[]; owner: boolean; cur: string;
}) {
  const [y, m] = month.split("-").map(Number);
  const prev = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
  const all = results.find((r) => r.staff_id === null);
  const people = results.filter((r) => r.staff_id !== null).sort((a, z) => Number(z.sales_minor) - Number(a.sales_minor));
  const won = quotes.filter((x) => x.status === "converted").length;
  const lost = quotes.filter((x) => x.status === "cancelled").length;
  const pct = (a: number, t: number | null) => (t ? Math.round((a / Number(t)) * 100) : null);
  const bar = (v: number | null) => v == null ? null : (
    <div style={{ background: "#e8eee9", borderRadius: 6, height: 8, marginTop: 4 }}>
      <div style={{ width: `${Math.min(100, v)}%`, background: v >= 100 ? "#2F7A4B" : "#B98A1E", height: 8, borderRadius: 6 }} />
    </div>
  );
  const allPct = pct(Number(all?.sales_minor ?? 0), all?.target_minor ?? null);
  return (
    <>
      <div className="row between" style={{ marginBottom: 10 }}>
        <Link className="btn small secondary" href={`/crm?tab=sales&month=${prev}`}>← {prev}</Link>
        <b>{month}</b>
        <Link className="btn small secondary" href={`/crm?tab=sales&month=${next}`}>{next} →</Link>
      </div>
      <div className="tiles" style={{ marginBottom: 12 }}>
        <div className="tile"><small>Sold (invoiced)</small><span className="big"><Money minor={all?.sales_minor ?? 0} currency={cur} /></span>
          {all?.target_minor != null && <small>Target <Money minor={all.target_minor} currency={cur} /> · {allPct}%</small>}
          {bar(allPct)}</div>
        <div className="tile"><small>Orders</small><span className="big">{all?.orders ?? 0}</span></div>
        <div className="tile"><small>New customers</small><span className="big">{all?.new_customers ?? 0}</span></div>
        <div className="tile"><small>Quotes won / lost / open</small><span className="big">{won} / {lost} / {quotes.length - won - lost}</span>
          {quotes.length > 0 && <small>{pct(won, quotes.length)}% won</small>}</div>
      </div>
      <div className="card table-wrap">
        <h2>Per salesperson</h2>
        <table className="small">
          <thead><tr><th>Name</th><th className="right">Sold</th><th className="right">Target</th><th>Done</th><th className="right">Orders</th><th className="right">New customers</th></tr></thead>
          <tbody>
            {people.length === 0 && <tr><td colSpan={6} className="muted">No sales this month yet.</td></tr>}
            {people.map((p) => {
              const v = pct(Number(p.sales_minor), p.target_minor);
              return (
                <tr key={p.staff_id}>
                  <td>{p.staff_name}</td>
                  <td className="right"><Money minor={p.sales_minor} currency={cur} /></td>
                  <td className="right">{p.target_minor != null ? <Money minor={p.target_minor} currency={cur} /> : "—"}</td>
                  <td style={{ minWidth: 80 }}>{v == null ? "—" : `${v}%`}{bar(v)}</td>
                  <td className="right">{p.orders}</td>
                  <td className="right">{p.new_customers}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="card">
        <h2>Customers and leads by stage</h2>
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          {STAGES.map((s) => <Link key={s.key} className="badge" href={`/crm?tab=all&stage=${s.key}`}>{s.label}: {rows.filter((r) => r.stage === s.key).length}</Link>)}
        </div>
      </div>
      {owner && (
        <div className="card">
          <h2>Targets for {month}</h2>
          <p className="muted small">Money to sell this month ({cur}). Leave empty and press Save to remove a target.</p>
          {[{ id: "", full_name: "Whole branch" }, ...staff].map((s) => {
            const now = s.id ? people.find((p) => p.staff_id === s.id)?.target_minor : all?.target_minor;
            return (
              <form key={s.id || "branch"} action={setTarget} className="row" style={{ gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
                <input type="hidden" name="month" value={month} />
                <input type="hidden" name="staff_id" value={s.id} />
                <span style={{ minWidth: 140 }}>{s.full_name}</span>
                <input name="target" inputMode="decimal" defaultValue={now != null ? String(Number(now) / 100) : ""} placeholder="e.g. 20000" style={{ width: 130 }} />
                <SubmitButton className="btn small secondary">Save</SubmitButton>
              </form>
            );
          })}
        </div>
      )}
    </>
  );
}
