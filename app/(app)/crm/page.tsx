import Link from "next/link";
import { CrmContactForm } from "@/components/CrmContactForm";
import { Flash, Money, Shell } from "@/components/Shell";
import { callList, callReasons, messagesFor, type CrmRow, type MessageKey } from "@/lib/crm";
import { CrmMessage } from "@/components/CrmMessage";
import { one, type SP } from "@/lib/flash";
import { fmtDate, todayLocal } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

const TABS = [
  ["call", "Call today"],
  ["owe", "Owe money"],
  ["quiet", "Not bought lately"],
  ["all", "All customers"],
] as const;
type Tab = (typeof TABS)[number][0];
const QUIET_DAYS = [7, 14, 30, 60];

/** CRM: whom to call today, who owes money, who has gone quiet. One tap to call, WhatsApp, quote or order. */
export default async function CrmPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "sales_clerk"] });
  const { me } = c;
  const sp = await searchParams;
  const tab: Tab = TABS.find(([k]) => k === one(sp.tab))?.[0] ?? "call";
  const quietDays = QUIET_DAYS.includes(Number(one(sp.days))) ? Number(one(sp.days)) : 14;
  const q = one(sp.q).trim().toLowerCase();
  const today = todayLocal();
  const sb = await supabaseServer();
  const { data } = await sb.from("customer_crm").select("*").eq("branch_id", me.branch.id).order("name").limit(2000);
  const rows = (data ?? []) as CrmRow[];
  const branch = me.branch.name;

  const calls = callList(rows, today);
  const owe = rows.filter((r) => Number(r.open_minor) > 0)
    .sort((a, b) => Number(b.overdue_minor) - Number(a.overdue_minor) || Number(b.open_minor) - Number(a.open_minor));
  const quiet = rows.filter((r) => r.orders_count === 0 || (r.days_since_last_order ?? 0) >= quietDays)
    .sort((a, b) => (b.days_since_last_order ?? 99999) - (a.days_since_last_order ?? 99999));
  const overdueTotal = rows.reduce((s, r) => s + Number(r.overdue_minor), 0);
  const openTotal = rows.reduce((s, r) => s + Number(r.open_minor), 0);
  const weekEnd = new Date(Date.parse(today) + 7 * 86_400_000).toISOString().slice(0, 10);
  const followWeek = rows.filter((r) => r.next_follow_up_on && r.next_follow_up_on <= weekEnd).length;
  const backTo = `/crm?tab=${tab}${tab === "quiet" ? `&days=${quietDays}` : ""}`;
  const cur = me.branch.currency;

  let list: { r: CrmRow; why: string[]; wa: MessageKey }[];
  if (tab === "call") list = calls.map(({ r, reasons }) => ({ r, why: reasons.map((x) => x.text),
    wa: reasons[0].kind === "overdue" ? "payment" : reasons[0].kind === "first_order" ? "welcome" : "reorder" }));
  else if (tab === "owe") list = owe.map((r) => ({ r, why: [Number(r.overdue_minor) > 0
    ? `Past due since ${fmtDate(r.oldest_due_on)}` : "Open, not yet due"], wa: "payment" }));
  else if (tab === "quiet") list = quiet.map((r) => ({ r, why: [r.orders_count === 0 ? "Never ordered"
    : `No order for ${r.days_since_last_order} days`], wa: r.orders_count === 0 ? "welcome" : "quiet" }));
  else list = rows.map((r) => ({ r, why: callReasons(r, today).map((x) => x.text), wa: "reorder" }));
  if (q) list = list.filter(({ r }) => `${r.name} ${r.phone ?? ""} ${r.location ?? ""}`.toLowerCase().includes(q));

  return (
    <Shell ctx={c} title="CRM" back="/">
      <Flash sp={sp} />
      <div className="tiles" style={{ marginBottom: 14 }}>
        <Link className="tile" href="/crm?tab=call"><small>Call today</small><span className="big">{calls.length}</span></Link>
        <Link className="tile" href="/crm?tab=owe"><small>Past due</small><span className="big" style={overdueTotal ? { color: "#7A3E06" } : undefined}><Money minor={overdueTotal} currency={cur} /></span></Link>
        <Link className="tile" href="/crm?tab=owe"><small>All open money</small><span className="big"><Money minor={openTotal} currency={cur} /></span></Link>
        <Link className="tile" href="/crm?tab=quiet&days=30"><small>Quiet 30+ days</small><span className="big">{rows.filter((r) => r.orders_count > 0 && (r.days_since_last_order ?? 0) >= 30).length}</span></Link>
        <div className="tile"><small>Follow-ups this week</small><span className="big">{followWeek}</span></div>
      </div>

      <div className="row" style={{ marginBottom: 10, flexWrap: "wrap" }}>
        {TABS.map(([k, label]) => (
          <Link key={k} href={`/crm?tab=${k}`} className={`btn small ${tab === k ? "" : "secondary"}`}>
            {label}{k === "call" ? ` (${calls.length})` : k === "owe" ? ` (${owe.length})` : ""}</Link>
        ))}
      </div>
      <form className="row" style={{ marginBottom: 12, gap: 8, flexWrap: "wrap" }}>
        <input type="hidden" name="tab" value={tab} />
        {tab === "quiet" && (
          <select name="days" defaultValue={String(quietDays)}>
            {QUIET_DAYS.map((d) => <option key={d} value={d}>No order for {d}+ days</option>)}
          </select>
        )}
        <input name="q" defaultValue={q} placeholder="Search name, phone, place" style={{ flex: 1, minWidth: 160 }} />
        <button className="btn small secondary" type="submit">Show</button>
      </form>

      {tab === "call" && <p className="muted small">Customers due to reorder (from their own order rhythm), follow-ups you set, money past due and new customers who never ordered. Call or WhatsApp, then log what they said: the customer leaves this list.</p>}

      {list.length === 0 && <div className="card muted">{tab === "call" ? "Nobody to call today. 👍" : "No customers here."}</div>}
      {list.map(({ r, why, wa }) => (
        <div className="card" key={r.customer_id}>
          <div className="row between" style={{ alignItems: "flex-start", gap: 8 }}>
            <div>
              <Link href={`/customers/${r.customer_id}`}><b>{r.name}</b></Link>
              <div className="muted small">{[r.phone, r.location].filter(Boolean).join(" · ")}</div>
            </div>
            {Number(r.open_minor) > 0 && <span className={`badge ${Number(r.overdue_minor) > 0 ? "warn" : ""}`}>Owes <Money minor={r.open_minor} currency={r.currency} /></span>}
          </div>
          {why.length > 0 && <div className="row" style={{ gap: 6, margin: "6px 0", flexWrap: "wrap" }}>{why.map((w) => <span key={w} className="badge">{w}</span>)}</div>}
          <div className="small muted">
            {r.orders_count} order{r.orders_count === 1 ? "" : "s"}
            {r.last_order_at && <> · last {fmtDate(r.last_order_at)}</>}
            {r.usual_bags ? <> · usually {r.usual_bags} bags</> : null}
            {r.orders_count >= 2 && <> · every ~{r.usual_gap_days} days</>}
            {r.open_orders > 0 && <> · {r.open_orders} open order{r.open_orders === 1 ? "" : "s"}</>}
            {r.last_contact_at && <> · last contact {fmtDate(r.last_contact_at)}</>}
            {r.next_follow_up_on && <> · reminder {fmtDate(r.next_follow_up_on)}</>}
          </div>
          <div className="row" style={{ gap: 6, marginTop: 8, flexWrap: "wrap" }}>
            {r.phone && <a className="btn small secondary" href={`tel:${r.phone}`}>📞 Call</a>}
            <Link className="btn small secondary" href={`/quotes?new=1&customer=${r.customer_id}`}>Quote</Link>
            <Link className="btn small secondary" href={`/orders/new?customer=${r.customer_id}`}>New order</Link>
          </div>
          <details style={{ marginTop: 8 }}>
            <summary className="small"><b>✍️ Write message</b> (ready text, send on WhatsApp or SMS)</summary>
            <div style={{ marginTop: 8 }}><CrmMessage customerId={r.customer_id} phone={r.phone} messages={messagesFor(r, branch, wa)} /></div>
          </details>
          <details style={{ marginTop: 6 }}>
            <summary className="small">Log call / note</summary>
            <div style={{ marginTop: 8 }}><CrmContactForm customerId={r.customer_id} backTo={backTo} compact /></div>
          </details>
        </div>
      ))}
    </Shell>
  );
}
