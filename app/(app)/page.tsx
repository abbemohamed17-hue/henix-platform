import Link from "next/link";
import { MillLiveHome } from "./mill/home";
import { ProductShowcase } from "@/components/ProductShowcase";
import { greeting, Modules, NeedsAttention, type Attention } from "@/components/Modules";
import { Money, Shell } from "@/components/Shell";
import { formatMinor } from "@/lib/money";
import { opsAttention } from "@/lib/ops-attention";
import { ctx, type Ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

const DAY = 86_400_000;

/** Control centre of a sales branch: greeting, stat tiles and what needs attention. */
async function ControlCentre({ c }: { c: Ctx }) {
  const sb = await supabaseServer();
  const { me } = c;
  const b = me.branch.id;
  const cur = me.branch.currency;
  const today = new Date().toISOString().slice(0, 10);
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

  return (
    <>
      <section className="hello">
        <p className="eyebrow">{me.branch.name} control centre</p>
        <h1>{greeting(me.full_name)}</h1>
        <p className="muted">{waiting ? `${waiting} new order${waiting > 1 ? "s" : ""} waiting` : "No new orders waiting"} · {bags.toLocaleString("en-US")} bags in store</p>
      </section>
      <div className="stats">
        {me.role === "owner" && <Link className="stat" href="/overview"><small>Sold today</small><b><Money minor={day?.sales_minor ?? 0} currency={cur} /></b><span>{day?.sold_bags ?? 0} bags</span></Link>}
        {me.role === "owner" && <Link className="stat" href="/money?tab=payments"><small>Money in today</small><b><Money minor={day?.payments_minor ?? 0} currency={cur} /></b><span>cash, bank, mobile</span></Link>}
        {sells && <Link className="stat" href="/money?tab=invoices"><small>Unpaid invoices</small><b><Money minor={unpaidTotal} currency={cur} /></b><span>{unpaid.length} open · {overdue.length} overdue</span></Link>}
        <Link className="stat" href="/orders"><small>Orders</small><b>{(waiting ?? 0) + (ready ?? 0)}</b><span>{waiting ?? 0} new · {ready ?? 0} to dispatch</span></Link>
        <Link className="stat" href="/stock"><small>Bags in store</small><b>{bags.toLocaleString("en-US")}</b><span>{low.length ? `${low.length} products low` : "stock OK"}</span></Link>
      </div>
      <div className="home-cols">
        <NeedsAttention items={attn} />
        {me.role === "owner" && (() => {
          const sum = (k: "sales_minor" | "payments_minor" | "expenses_minor") => (month ?? []).reduce((a, r) => a + Number(r[k] ?? 0), 0);
          const sales = sum("sales_minor"), paid = sum("payments_minor"), spent = sum("expenses_minor");
          const max = Math.max(sales, paid, spent, 1);
          return (
            <div className="panel money-panel">
              <div className="panel-head"><b>Money this month</b><Link href="/overview" className="small">Details →</Link></div>
              {([["Sold", sales, "var(--green)"], ["Money in", paid, "var(--green-2)"], ["Spent", spent, "#C2410C"]] as const).map(([l, v, col]) => (
                <div key={l} className="money-row">
                  <div className="row between"><span className="muted">{l}</span><b><Money minor={v} currency={cur} /></b></div>
                  <div className="bar"><span style={{ width: `${Math.round((v / max) * 100)}%`, background: col }} /></div>
                </div>
              ))}
              <div className="row between money-net"><span>Money in − spent</span><b><Money minor={paid - spent} currency={cur} /></b></div>
            </div>
          );
        })()}
      </div>
    </>
  );
}

export default async function Home() {
  const c = await ctx();
  const staff = c.me.role !== "accountant";
  if (c.me.branch.kind === "mill") {
    return (
      <Shell ctx={c} title={c.t("home.ops", { branch: c.me.branch.name })} hideTitle>
        <MillLiveHome c={c} />
      </Shell>
    );
  }
  return (
    <Shell ctx={c} title={staff ? c.t("home.ops", { branch: c.me.branch.name }) : c.t("common.home")} hideTitle>
      {c.me.role === "accountant" && <div className="notice info">{c.t("common.read_only")}</div>}
      {c.me.role === "mechanic" ? (
        <><section className="hello"><p className="eyebrow">{c.me.branch.name}</p><h1>{greeting(c.me.full_name)}</h1></section>
          <NeedsAttention items={await opsAttention(c)} /></>
      ) : staff ? <ControlCentre c={c} /> : (
        <section className="hello"><p className="eyebrow">{c.me.branch.name}</p><h1>{greeting(c.me.full_name)}</h1></section>
      )}
      <Modules c={c} />
      {staff && c.me.role !== "mechanic" && <ProductShowcase c={c} />}
    </Shell>
  );
}
