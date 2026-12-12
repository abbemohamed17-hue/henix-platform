import { todayLocal } from "@/lib/format";
import { branchTitle } from "@/lib/branding";
import Link from "next/link";
import { MillLiveHome } from "./mill/home";
import { ProductShowcase } from "@/components/ProductShowcase";
import { greeting, Modules, NeedsAttention, type Attention } from "@/components/Modules";
import { Flash, Money, Shell } from "@/components/Shell";
import { MorningNotice } from "@/components/MorningNotice";
import { formatMinor } from "@/lib/money";
import { opsAttention } from "@/lib/ops-attention";
import { ctx, type Ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

const DAY = 86_400_000;

/** Control centre of a sales branch: greeting, stat tiles and what needs attention. */
async function ControlCentre({ c, view }: { c: Ctx; view: Record<string, string> }) {
  const sb = await supabaseServer();
  const { me } = c;
  const b = me.branch.id;
  const cur = me.branch.currency;
  const today = todayLocal();
  const sells = me.role === "owner" || me.role === "sales_clerk";
  const monthStart = today.slice(0, 8) + "01";
  const [{ data: month }, { data: day }, { count: waiting }, { count: ready }, { data: stock }, { data: open }, { data: onWay }] = await Promise.all([
    me.role === "owner" ? sb.from("daily_overview").select("sales_minor, payments_minor, expenses_minor").eq("branch_id", b).gte("day", monthStart) : Promise.resolve({ data: [] as { sales_minor: number; payments_minor: number; expenses_minor: number }[] }),
    sb.from("daily_overview").select("*").eq("branch_id", b).eq("day", today).maybeSingle(),
    sb.from("orders").select("id", { count: "exact", head: true }).eq("branch_id", b).eq("status", "new"),
    sb.from("orders").select("id", { count: "exact", head: true }).eq("branch_id", b).eq("status", "confirmed"),
    sb.from("stock_by_product").select("name, bags, is_low, reorder_level_bags").eq("branch_id", b),
    sells ? sb.from("invoice_status").select("invoice_id, number, issued_on, open_minor, is_void").eq("branch_id", b).gt("open_minor", 0).order("issued_on") : Promise.resolve({ data: [] }),
    sb.from("receipts").select("id, number, truck_plate, source").eq("branch_id", b).eq("status", "draft"),
  ]);
  const bags = (stock ?? []).reduce((a, s) => a + Number(s.bags), 0);
  const unpaid = (open ?? []).filter((i) => !i.is_void);
  const unpaidTotal = unpaid.reduce((a, i) => a + Number(i.open_minor), 0);
  const overdue = unpaid.filter((i) => Date.now() - new Date(i.issued_on).getTime() > 14 * DAY);
  const low = (stock ?? []).filter((s) => s.is_low && s.reorder_level_bags > 0);

  const attn: Attention[] = [];
  if (sells && waiting) attn.push({ tag: `${waiting} new`, title: `${waiting} order${waiting > 1 ? "s" : ""} waiting to be confirmed`, note: "From order links, web shop and WhatsApp", href: "/orders?status=new", action: "Confirm", tone: "bad" });
  if (ready) attn.push({ tag: `${ready} ready`, title: `${ready} order${ready > 1 ? "s" : ""} to load and dispatch`, href: "/orders?status=confirmed", action: "Dispatch" });
  for (const i of overdue.slice(0, 3)) {
    const days = Math.floor((Date.now() - new Date(i.issued_on).getTime()) / DAY);
    attn.push({ tag: `Overdue ${days} days`, title: `${i.number} · ${formatMinor(i.open_minor, cur)}`, note: "Not paid yet", href: `/invoices/${i.invoice_id}`, action: "Send reminder", tone: "bad" });
  }
  for (const r of (onWay ?? []).slice(0, 2)) attn.push({ tag: r.source === "transfer" ? "On the way" : "Draft", title: `Truck ${r.truck_plate ?? r.number ?? ""} to check and post`, note: "Stock counts only after Post", href: `/receipts/${r.id}`, action: "Check" });
  attn.push(...(await opsAttention(c)));
  if (low.length) attn.push({ tag: `${low.length} low`, title: `Low stock: ${low.slice(0, 3).map((s) => s.name).join(", ")}${low.length > 3 ? "…" : ""}`, href: "/stock", action: "View stock" });

  const tab = ["overview", "operations", "finance"].includes(view.tab) ? view.tab : "overview";
  const wanted = ["orders", "invoices", "expenses"].includes(view.list) ? view.list : tab === "finance" ? "invoices" : "orders";
  // a role that may not see invoices or expenses gets the orders list, with matching headings
  const list = (wanted === "invoices" && !sells) || (wanted === "expenses" && me.role !== "owner") ? "orders" : wanted;
  const showMoney = me.role === "owner" && tab !== "operations";
  const [recent, stockFilter] = [await (
    list === "invoices" ? sb.from("invoice_status").select("invoice_id, number, issued_on, total_minor, open_minor, is_void").eq("branch_id", b).order("issued_on", { ascending: false }).limit(8)
    : list === "expenses" ? sb.from("expenses").select("id, spent_on, category, description, amount_minor").eq("branch_id", b).is("cancelled_at", null).order("spent_on", { ascending: false }).limit(8)
    : sb.from("orders").select("id, number, status, channel, ordered_at, customers(name)").eq("branch_id", b).order("ordered_at", { ascending: false }).limit(8)
  ), view.stock === "low" ? "low" : "all"];
  const rows = (recent.data ?? []) as unknown as Record<string, unknown>[];
  const stockRows = (stock ?? []).filter((s) => stockFilter === "all" || (s.is_low && s.reorder_level_bags > 0)).sort((a, z) => Number(z.bags) - Number(a.bags));
  const now = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Mogadishu" }).format(new Date());
  const href = (p: Record<string, string>) => "/?" + new URLSearchParams({ tab, list, ...(stockFilter === "low" ? { stock: "low" } : {}), ...p }).toString();
  const pill = (st: string) => <span className={`pill ${st === "new" ? "bad" : st === "paid" || st === "delivered" || st === "Paid" ? "ok" : st === "Open" ? "warn" : ""}`}>{st}</span>;

  return (
    <>
      <div className="oc-head">
        <div>
          <p className="eyebrow">{branchTitle(me.branch, me.company.short_name)} · sales operations</p>
          <h1>{greeting(me.full_name)}</h1>
          <p className="muted small">Updated {now} · {waiting ? `${waiting} new order${waiting > 1 ? "s" : ""} waiting` : "no new orders waiting"}</p>
        </div>
        <nav className="seg" aria-label="View">
          {(["overview", "operations", "finance"] as const).filter((x) => x !== "finance" || sells).map((x) => (
            <Link key={x} href={"/?" + new URLSearchParams({ tab: x }).toString()} className={tab === x ? "on" : ""}>{x[0].toUpperCase() + x.slice(1)}</Link>
          ))}
        </nav>
      </div>

      <div className="kpi5">
        {me.role === "owner" && <Link className="k" href="/overview"><span className="k-label">Sold today</span><span className="k-tag green">{day?.sold_bags ?? 0} bags</span><b className="num"><Money minor={day?.sales_minor ?? 0} currency={cur} /></b><small>invoiced today</small></Link>}
        {me.role === "owner" && <Link className="k" href="/money?tab=payments"><span className="k-label">Money in</span><span className="k-tag mint">today</span><b className="num"><Money minor={day?.payments_minor ?? 0} currency={cur} /></b><small>cash, bank, mobile</small></Link>}
        {sells && <Link className="k" href="/money?tab=invoices"><span className="k-label">Unpaid</span><span className={`k-tag ${overdue.length ? "red" : "green"}`}>{overdue.length} overdue</span><b className="num"><Money minor={unpaidTotal} currency={cur} /></b><small>{unpaid.length} open invoices</small></Link>}
        <Link className="k" href="/orders"><span className="k-label">Orders</span><span className={`k-tag ${waiting ? "amber" : "green"}`}>{waiting ?? 0} new</span><b className="num">{(waiting ?? 0) + (ready ?? 0)}</b><small>{ready ?? 0} to dispatch</small></Link>
        <Link className="k" href="/stock"><span className="k-label">Bags in store</span><span className={`k-tag ${low.length ? "red" : "green"}`}>{low.length ? `${low.length} low` : "OK"}</span><b className="num">{bags.toLocaleString("en-US")}</b><small>{(stock ?? []).length} products</small></Link>
      </div>

      <div className="oc-grid">
        <div className="panel oc-left">
          <div className="panel-head"><b>Stock register</b><Link className="small" href="/stock">Open →</Link></div>
          <div className="chips-sm">
            <Link href={href({ stock: "all" })} className={stockFilter === "all" ? "on" : ""}>All <span>{(stock ?? []).length}</span></Link>
            <Link href={href({ stock: "low" })} className={stockFilter === "low" ? "on" : ""}>Low <span>{low.length}</span></Link>
          </div>
          {stockRows.slice(0, 10).map((s) => (
            <div key={s.name} className="reg-row"><span>{s.name}</span><b className="num">{Number(s.bags).toLocaleString("en-US")}</b>{s.is_low && s.reorder_level_bags > 0 && <span className="pill bad">low</span>}</div>
          ))}
          {!stockRows.length && <p className="muted small">Nothing here.</p>}
        </div>

        <div className="panel oc-main">
          <div className="tabs-sm">
            <Link href={href({ list: "orders" })} className={list === "orders" ? "on" : ""}>Orders</Link>
            {sells && <Link href={href({ list: "invoices" })} className={list === "invoices" ? "on" : ""}>Invoices</Link>}
            {me.role === "owner" && <Link href={href({ list: "expenses" })} className={list === "expenses" ? "on" : ""}>Expenses</Link>}
          </div>
          <div className="table-wrap"><table className="oc-table">
            {list === "orders" && <><thead><tr><th>Order</th><th>Customer</th><th>Channel</th><th>Status</th></tr></thead><tbody>
              {rows.map((o) => <tr key={String(o.id)}><td><Link className="id-link" href={`/orders/${o.id}`}>{String(o.number)}</Link></td><td>{(o.customers as { name: string } | null)?.name ?? "—"}</td><td className="muted">{String(o.channel)}</td><td>{pill(String(o.status))}</td></tr>)}
            </tbody></>}
            {list === "invoices" && <><thead><tr><th>Invoice</th><th>Date</th><th className="right">Total</th><th>Status</th></tr></thead><tbody>
              {rows.map((i) => <tr key={String(i.invoice_id)}><td><Link className="id-link" href={`/invoices/${i.invoice_id}`}>{String(i.number)}</Link></td><td className="muted">{String(i.issued_on)}</td><td className="right num"><Money minor={Number(i.total_minor)} currency={cur} /></td><td>{pill(i.is_void ? "Cancelled" : Number(i.open_minor) > 0 ? "Open" : "Paid")}</td></tr>)}
            </tbody></>}
            {list === "expenses" && <><thead><tr><th>Date</th><th>Category</th><th>What</th><th className="right">Amount</th></tr></thead><tbody>
              {rows.map((e) => <tr key={String(e.id)}><td className="muted">{String(e.spent_on)}</td><td>{String(e.category)}</td><td>{String(e.description ?? "")}</td><td className="right num"><Money minor={Number(e.amount_minor)} currency={cur} /></td></tr>)}
            </tbody></>}
          </table></div>
          {!rows.length && <p className="muted small">Nothing yet.</p>}
          <Link className="small" href={list === "orders" ? "/orders" : `/money?tab=${list}`}>See all {list} →</Link>
        </div>

        <div className="oc-right">
          {tab !== "finance" && <NeedsAttention items={attn} />}
          {showMoney && (() => {
            const sum = (k: "sales_minor" | "payments_minor" | "expenses_minor") => (month ?? []).reduce((a, r) => a + Number(r[k] ?? 0), 0);
            const sales = sum("sales_minor"), paid = sum("payments_minor"), spent = sum("expenses_minor");
            return (
              <div className="panel money-panel">
                <div className="panel-head"><b>Money this month</b></div>
                {([["Sold", sales], ["Money in", paid], ["Spent", spent], ["Unpaid now", unpaidTotal]] as const).map(([l, v]) => (
                  <div key={l} className="row between money-line"><span className="muted">{l}</span><b className="num"><Money minor={v} currency={cur} /></b></div>
                ))}
                <div className="row between money-net"><span>Money in − spent</span><b className="num"><Money minor={paid - spent} currency={cur} /></b></div>
                <Link className="small" href="/overview">Open finance →</Link>
              </div>
            );
          })()}
          {tab === "finance" && !showMoney && <NeedsAttention items={attn} />}
        </div>
      </div>
    </>
  );
}

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const c = await ctx();
  const sp = await searchParams;
  const view = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, String(Array.isArray(v) ? v[0] : v ?? "")]));
  const staff = c.me.role !== "accountant";
  if (c.me.branch.kind === "mill") {
    return (
      <Shell ctx={c} title={c.t("home.ops", { branch: c.me.branch.name })} hideTitle>
        <Flash sp={sp} />
        <MorningNotice c={c} />
        <MillLiveHome c={c} view={view} />
      </Shell>
    );
  }
  return (
    <Shell ctx={c} title={staff ? c.t("home.ops", { branch: c.me.branch.name }) : c.t("common.home")} hideTitle>
      <Flash sp={sp} />
      <MorningNotice c={c} />
      {c.me.role === "accountant" && <div className="notice info">{c.t("common.read_only")}</div>}
      {c.me.role === "mechanic" ? (
        <><section className="hello"><p className="eyebrow">{c.me.branch.name}</p><h1>{greeting(c.me.full_name)}</h1></section>
          <NeedsAttention items={await opsAttention(c)} /></>
      ) : staff ? <ControlCentre c={c} view={view} /> : (
        <section className="hello"><p className="eyebrow">{c.me.branch.name}</p><h1>{greeting(c.me.full_name)}</h1></section>
      )}
      <Modules c={c} />
      {staff && c.me.role !== "mechanic" && <ProductShowcase c={c} />}
    </Shell>
  );
}
