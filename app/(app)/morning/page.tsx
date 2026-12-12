import Link from "next/link";
import { Money, Shell } from "@/components/Shell";
import { PrintButton } from "@/components/PrintButton";
import { one, type SP } from "@/lib/flash";
import { appUrl, isoDateOr, todayLocal } from "@/lib/format";
import { buildMorning, dayBefore, morningText, shareLink, type BranchMorning } from "@/lib/morning";
import { loadMorning } from "@/lib/morning-data";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

/** The owner's morning report: yesterday per branch, printable and ready to share on WhatsApp. */
export default async function MorningPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner"], perm: "reports" });
  const { t, me } = c;
  const sp = await searchParams;
  const today = todayLocal();
  const yesterday = dayBefore(today);
  const asked = isoDateOr(one(sp.d), yesterday);
  const day = asked > today ? today : asked;
  const sb = await supabaseServer();
  // every branch this login can open; the database refuses the others (owner / accountant with the reports tick)
  const report = buildMorning(day, await loadMorning(sb, "morning_report", me.branches.map((b) => b.id), day));
  // opened: the notice on the home screen goes away for these branches and this day
  await Promise.all(report.branches.map((b) => sb.rpc("mark_morning_read", { p_branch: b.branch.id, p_day: day })));
  const text = morningText(report, appUrl() ? `${appUrl()}/morning?d=${day}` : undefined);

  return (
    <Shell ctx={c} title={t("menu.morning")} back="/">
      {me.role === "accountant" && <div className="notice info">{t("common.read_only")}</div>}
      <div className="card no-print">
        <form className="row" style={{ alignItems: "flex-end" }}>
          <div><label htmlFor="d">Day</label><input id="d" type="date" name="d" defaultValue={day} max={today} /></div>
          <button className="btn secondary" type="submit">{t("common.show")}</button>
          {day !== yesterday && <Link className="btn secondary" href="/morning">Yesterday</Link>}
        </form>
        <div className="row" style={{ marginTop: 12 }}>
          <PrintButton />
          <a className="btn accent" href={shareLink(text)} target="_blank" rel="noopener noreferrer">Share on WhatsApp</a>
        </div>
        <p className="muted small" style={{ marginTop: 8 }}>
          {process.env.RESEND_API_KEY && process.env.MORNING_REPORT_TO
            ? "This report is also sent by email every morning at 07:00."
            : "Email at 07:00 is off. To switch it on, the developer sets RESEND_API_KEY and MORNING_REPORT_TO."}
        </p>
      </div>

      <h1 style={{ margin: "4px 0 12px" }}>{report.dayLabel}</h1>
      {report.branches.length === 0 && <div className="card muted">{t("common.none")}</div>}
      {report.branches.map((b) => <BranchCard key={b.branch.id} b={b} />)}
    </Shell>
  );
}

function BranchCard({ b }: { b: BranchMorning }) {
  const cur = b.branch.currency;
  return (
    <section className="card" style={{ breakInside: "avoid" }}>
      <h2>{b.branch.name} <span className="muted small">({cur})</span></h2>
      {b.alerts.length > 0 && (
        <div style={{ background: "#FDF1D3", color: "#7A3E06", borderRadius: 10, padding: "10px 12px", margin: "8px 0 12px" }}>
          {b.alerts.map((a) => <div key={a}>⚠ {a}</div>)}
        </div>
      )}
      <div className="tiles">
        <div className="tile"><small>Sales · {b.sales.count} invoices · {b.sales.bags} bags</small><span className="big"><Money minor={b.sales.total_minor} currency={cur} /></span></div>
        <div className="tile"><small>Money in</small><span className="big"><Money minor={b.money_in_minor} currency={cur} /></span></div>
        <div className="tile"><small>Expenses</small><span className="big"><Money minor={b.expenses_minor} currency={cur} /></span></div>
        <div className="tile"><small>Money in − expenses</small><span className="big"><Money minor={b.net_minor} currency={cur} /></span></div>
      </div>
      {b.quiet && <p className="muted">A quiet day: nothing sold, received or spent.</p>}

      {b.sales.top.length > 0 && (<>
        <h3>Top products</h3>
        <div className="table-wrap"><table className="small"><tbody>
          {b.sales.top.map((p) => <tr key={p.name}><td>{p.name}</td><td className="right">{p.bags} bags</td><td className="right"><Money minor={p.total_minor} currency={cur} /></td></tr>)}
        </tbody></table></div>
      </>)}

      {b.owing && (<>
        <h3>Owing most · total <Money minor={b.owing.total_minor} currency={cur} />{b.owing.overdue_minor > 0 && <>, <span style={{ color: "#7A3E06" }}><Money minor={b.owing.overdue_minor} currency={cur} /> overdue</span></>}</h3>
        {b.owing.customers.length === 0 ? <p className="muted small">Nobody owes money.</p> : (
          <div className="table-wrap"><table className="small">
            <thead><tr><th>Customer</th><th className="right">Owes</th><th className="right">Overdue</th></tr></thead>
            <tbody>{b.owing.customers.map((x, i) => <tr key={i}><td>{x.name}</td><td className="right"><Money minor={x.balance_minor} currency={cur} /></td><td className="right">{x.overdue_minor ? <Money minor={x.overdue_minor} currency={cur} /> : "—"}</td></tr>)}</tbody>
          </table></div>
        )}
      </>)}

      {b.low_stock && (<>
        <h3>Low stock</h3>
        {b.low_stock.length === 0 ? <p className="muted small">Nothing low.</p> : (
          <p>{b.low_stock.map((s) => `${s.name} (${s.bags} of ${s.reorder_level_bags})`).join(", ")}</p>
        )}
      </>)}

      {b.orders && (<>
        <h3>Orders not dispatched · {b.orders.open}{b.orders.late_count > 0 && `, ${b.orders.late_count} late`}</h3>
        {b.orders.late.length === 0 ? <p className="muted small">No order waits {b.orders.late_days} days or more.</p> : (
          <div className="table-wrap"><table className="small"><tbody>
            {b.orders.late.map((o) => <tr key={o.number}><td>{o.number}</td><td>{o.customer ?? "—"}</td><td>{o.status}</td><td className="right">{o.days} days</td></tr>)}
          </tbody></table></div>
        )}
      </>)}

      {b.inbox && (
        <p><b>Inbox:</b> {b.inbox.new_that_day} new that day, {b.inbox.unread} unread now. <Link className="no-print" href="/inbox">Open inbox →</Link></p>
      )}
    </section>
  );
}
