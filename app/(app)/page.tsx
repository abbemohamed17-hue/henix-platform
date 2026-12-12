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
  const { me, t } = c;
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
  if (sells && waiting) attn.push({ tag: t("home.attn_new_tag", { n: waiting }), title: t("home.attn_new_title", { n: waiting }), note: t("home.attn_new_note"), href: "/orders?status=new", action: t("home.attn_confirm"), tone: "bad" });
  if (ready) attn.push({ tag: t("home.attn_ready_tag", { n: ready }), title: t("home.attn_ready_title", { n: ready }), href: "/orders?status=confirmed", action: t("orders.dispatch") });
  for (const i of overdue.slice(0, 3)) {
    const days = Math.floor((Date.now() - new Date(i.issued_on).getTime()) / DAY);
    attn.push({ tag: t("home.overdue_tag", { n: days }), title: `${i.number} · ${formatMinor(i.open_minor, cur)}`, note: t("home.not_paid"), href: `/invoices/${i.invoice_id}`, action: t("home.send_reminder"), tone: "bad" });
  }
  for (const r of (onWay ?? []).slice(0, 2)) attn.push({ tag: r.source === "transfer" ? t("home.on_the_way") : t("receipt.draft"), title: t("home.truck_check", { truck: r.truck_plate ?? r.number ?? "" }), note: t("home.truck_note"), href: `/receipts/${r.id}`, action: t("home.check") });
  attn.push(...(await opsAttention(c)));
  if (low.length) attn.push({ tag: t("home.low_tag", { n: low.length }), title: t("home.low_title", { what: `${low.slice(0, 3).map((s) => s.name).join(", ")}${low.length > 3 ? "…" : ""}` }), href: "/stock", action: t("home.view_stock") });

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
  // tone by the stored status; the text in the user's language
  const pill = (st: string, label: string) => <span className={`pill ${st === "new" ? "bad" : st === "paid" || st === "delivered" ? "ok" : st === "open" ? "warn" : ""}`}>{label}</span>;
  const tabLabel = { overview: t("home.tab_overview"), operations: t("home.tab_operations"), finance: t("home.tab_finance") };

  return (
    <>
      <div className="oc-head">
        <div>
          <p className="eyebrow">{t("home.eyebrow", { branch: branchTitle(me.branch, me.company.short_name) })}</p>
          <h1>{greeting(me.full_name, t)}</h1>
          <p className="muted small">{t("home.updated", { time: now })} · {waiting ? t("home.new_waiting", { n: waiting }) : t("home.none_waiting")}</p>
        </div>
        <nav className="seg" aria-label={t("home.view")}>
          {(["overview", "operations", "finance"] as const).filter((x) => x !== "finance" || sells).map((x) => (
            <Link key={x} href={"/?" + new URLSearchParams({ tab: x }).toString()} className={tab === x ? "on" : ""}>{tabLabel[x]}</Link>
          ))}
        </nav>
      </div>

      <div className="kpi5">
        {me.role === "owner" && <Link className="k" href="/overview"><span className="k-label">{t("home.k_sold_today")}</span><span className="k-tag green">{t("home.k_bags", { n: day?.sold_bags ?? 0 })}</span><b className="num"><Money minor={day?.sales_minor ?? 0} currency={cur} /></b><small>{t("home.k_invoiced_today")}</small></Link>}
        {me.role === "owner" && <Link className="k" href="/money?tab=payments"><span className="k-label">{t("home.k_money_in")}</span><span className="k-tag mint">{t("home.k_today")}</span><b className="num"><Money minor={day?.payments_minor ?? 0} currency={cur} /></b><small>{t("home.k_cash_bank")}</small></Link>}
        {sells && <Link className="k" href="/money?tab=invoices"><span className="k-label">{t("home.k_unpaid")}</span><span className={`k-tag ${overdue.length ? "red" : "green"}`}>{t("home.k_overdue", { n: overdue.length })}</span><b className="num"><Money minor={unpaidTotal} currency={cur} /></b><small>{t("home.k_open_invoices", { n: unpaid.length })}</small></Link>}
        <Link className="k" href="/orders"><span className="k-label">{t("menu.orders")}</span><span className={`k-tag ${waiting ? "amber" : "green"}`}>{t("home.k_new", { n: waiting ?? 0 })}</span><b className="num">{(waiting ?? 0) + (ready ?? 0)}</b><small>{t("home.k_to_dispatch", { n: ready ?? 0 })}</small></Link>
        <Link className="k" href="/stock"><span className="k-label">{t("home.k_bags_store")}</span><span className={`k-tag ${low.length ? "red" : "green"}`}>{low.length ? t("home.low_tag", { n: low.length }) : t("import.ok")}</span><b className="num">{bags.toLocaleString("en-US")}</b><small>{t("home.k_products", { n: (stock ?? []).length })}</small></Link>
      </div>

      <div className="oc-grid">
        <div className="panel oc-left">
          <div className="panel-head"><b>{t("home.stock_register")}</b><Link className="small" href="/stock">{t("home.open")}</Link></div>
          <div className="chips-sm">
            <Link href={href({ stock: "all" })} className={stockFilter === "all" ? "on" : ""}>{t("orders.all")} <span>{(stock ?? []).length}</span></Link>
            <Link href={href({ stock: "low" })} className={stockFilter === "low" ? "on" : ""}>{t("home.low")} <span>{low.length}</span></Link>
          </div>
          {stockRows.slice(0, 10).map((s) => (
            <div key={s.name} className="reg-row"><span>{s.name}</span><b className="num">{Number(s.bags).toLocaleString("en-US")}</b>{s.is_low && s.reorder_level_bags > 0 && <span className="pill bad">{t("home.low_pill")}</span>}</div>
          ))}
          {!stockRows.length && <p className="muted small">{t("home.nothing_here")}</p>}
        </div>

        <div className="panel oc-main">
          <div className="tabs-sm">
            <Link href={href({ list: "orders" })} className={list === "orders" ? "on" : ""}>{t("menu.orders")}</Link>
            {sells && <Link href={href({ list: "invoices" })} className={list === "invoices" ? "on" : ""}>{t("money.invoices")}</Link>}
            {me.role === "owner" && <Link href={href({ list: "expenses" })} className={list === "expenses" ? "on" : ""}>{t("money.expenses")}</Link>}
          </div>
          <div className="table-wrap"><table className="oc-table">
            {list === "orders" && <><thead><tr><th>{t("home.th_order")}</th><th>{t("orders.customer")}</th><th>{t("orders.channel")}</th><th>{t("common.status")}</th></tr></thead><tbody>
              {rows.map((o) => <tr key={String(o.id)}><td><Link className="id-link" href={`/orders/${o.id}`}>{String(o.number)}</Link></td><td>{(o.customers as { name: string } | null)?.name ?? "—"}</td><td className="muted">{t(`channel.${o.channel}` as never)}</td><td>{pill(String(o.status), t(`status.${o.status}` as never))}</td></tr>)}
            </tbody></>}
            {list === "invoices" && <><thead><tr><th>{t("invoice.title")}</th><th>{t("common.date")}</th><th className="right">{t("common.total")}</th><th>{t("common.status")}</th></tr></thead><tbody>
              {rows.map((i) => <tr key={String(i.invoice_id)}><td><Link className="id-link" href={`/invoices/${i.invoice_id}`}>{String(i.number)}</Link></td><td className="muted">{String(i.issued_on)}</td><td className="right num"><Money minor={Number(i.total_minor)} currency={cur} /></td><td>{i.is_void ? pill("cancelled", t("status.cancelled")) : Number(i.open_minor) > 0 ? pill("open", t("invoice.open")) : pill("paid", t("invoice.paid"))}</td></tr>)}
            </tbody></>}
            {list === "expenses" && <><thead><tr><th>{t("common.date")}</th><th>{t("money.category")}</th><th>{t("changes.what")}</th><th className="right">{t("common.amount")}</th></tr></thead><tbody>
              {rows.map((e) => <tr key={String(e.id)}><td className="muted">{String(e.spent_on)}</td><td>{String(e.category)}</td><td>{String(e.description ?? "")}</td><td className="right num"><Money minor={Number(e.amount_minor)} currency={cur} /></td></tr>)}
            </tbody></>}
          </table></div>
          {!rows.length && <p className="muted small">{t("overview.nothing")}</p>}
          <Link className="small" href={list === "orders" ? "/orders" : `/money?tab=${list}`}>{t("home.see_all")}</Link>
        </div>

        <div className="oc-right">
          {tab !== "finance" && <NeedsAttention items={attn} t={t} />}
          {showMoney && (() => {
            const sum = (k: "sales_minor" | "payments_minor" | "expenses_minor") => (month ?? []).reduce((a, r) => a + Number(r[k] ?? 0), 0);
            const sales = sum("sales_minor"), paid = sum("payments_minor"), spent = sum("expenses_minor");
            return (
              <div className="panel money-panel">
                <div className="panel-head"><b>{t("home.money_month")}</b></div>
                {([[t("home.m_sold"), sales], [t("home.k_money_in"), paid], [t("home.m_spent"), spent], [t("home.m_unpaid"), unpaidTotal]] as const).map(([l, v]) => (
                  <div key={l} className="row between money-line"><span className="muted">{l}</span><b className="num"><Money minor={v} currency={cur} /></b></div>
                ))}
                <div className="row between money-net"><span>{t("home.m_net")}</span><b className="num"><Money minor={paid - spent} currency={cur} /></b></div>
                <Link className="small" href="/overview">{t("home.open_finance")}</Link>
              </div>
            );
          })()}
          {tab === "finance" && !showMoney && <NeedsAttention items={attn} t={t} />}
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
        <><section className="hello"><p className="eyebrow">{c.me.branch.name}</p><h1>{greeting(c.me.full_name, c.t)}</h1></section>
          <NeedsAttention items={await opsAttention(c)} t={c.t} /></>
      ) : staff ? <ControlCentre c={c} view={view} /> : (
        <section className="hello"><p className="eyebrow">{c.me.branch.name}</p><h1>{greeting(c.me.full_name, c.t)}</h1></section>
      )}
      <Modules c={c} />
      {staff && c.me.role !== "mechanic" && <ProductShowcase c={c} />}
    </Shell>
  );
}
