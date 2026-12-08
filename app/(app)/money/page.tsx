import { SubmitButton } from "@/components/SubmitButton";
import { RequestKey } from "@/components/RequestKey";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Flash, Money, Shell } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { fmtDate , todayLocal } from "@/lib/format";
import { moneyTabs } from "@/lib/menu";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { addExpense } from "./actions";

const CATEGORIES = ["Transport", "Fuel", "Rent", "Wages", "Loading", "Phone and internet", "Repairs", "Other"];

export default async function MoneyPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx();
  const { t, me } = c;
  const tabs = moneyTabs(me);
  if (!tabs.invoices && !tabs.payments && !tabs.expenses) redirect(`/?err=${encodeURIComponent("You do not have access to money. Ask the owner if you need it.")}`);
  const sp = await searchParams;
  const tab = (["invoices", "payments", "expenses"] as const).find((x) => x === one(sp.tab) && tabs[x])
    ?? (tabs.invoices ? "invoices" : tabs.payments ? "payments" : "expenses");
  const write = ["owner", "sales_clerk"].includes(me.role);
  const sb = await supabaseServer();
  const b = me.branch.id;
  const [inv, pay, exp, custs] = await Promise.all([
    tab === "invoices" ? sb.from("invoice_status").select("*").eq("branch_id", b).order("issued_on", { ascending: false }).limit(100) : null,
    tab === "payments" ? sb.from("customer_payments").select("*, customers(name), invoices(number)").eq("branch_id", b).order("paid_on", { ascending: false }).limit(100) : null,
    tab === "expenses" ? sb.from("expenses").select("*").eq("branch_id", b).order("spent_on", { ascending: false }).limit(100) : null,
    tab === "invoices" ? sb.from("customers").select("id, name").eq("branch_id", b) : null,
  ]);
  const cname = new Map((custs?.data ?? []).map((x) => [x.id, x.name]));
  return (
    <Shell ctx={c} title={t("money.title")} back="/">
      <Flash sp={sp} />
      {me.role === "accountant" && <div className="notice info">{t("common.read_only")}</div>}
      <div className="row" style={{ marginBottom: 12 }}>
        {(["invoices", "payments", "expenses"] as const).filter((x) => tabs[x]).map((x) => (
          <Link key={x} href={`/money?tab=${x}`} className={`btn small ${tab === x ? "" : "secondary"}`}>{t(`money.${x}`)}</Link>
        ))}
      </div>
      {inv && (
        <div className="card table-wrap"><table>
          <thead><tr><th>{t("invoice.number")}</th><th>{t("common.date")}</th><th>{t("orders.customer")}</th><th className="right">{t("common.total")}</th><th className="right">{t("invoice.open")}</th></tr></thead>
          <tbody>{(inv.data ?? []).map((i) => (
            <tr key={i.invoice_id}>
              <td><Link href={`/invoices/${i.invoice_id}`}>{i.number}</Link>{i.is_void && <> <span className="badge warn">Cancelled</span></>}</td><td>{fmtDate(i.issued_on)}</td>
              <td>{write ? <Link href={`/customers/${i.customer_id}`}>{cname.get(i.customer_id)}</Link> : cname.get(i.customer_id) ?? ""}</td>
              <td className="right"><Money minor={i.total_minor} currency={i.currency} /></td>
              <td className="right">{i.is_void ? "—" : Number(i.open_minor) > 0 ? <span className="badge warn"><Money minor={i.open_minor} currency={i.currency} /></span> : <span className="badge ok">{t("invoice.paid")}</span>}</td>
            </tr>))}</tbody>
        </table></div>
      )}
      {pay && (
        <div className="card table-wrap">
          {write && <p className="small muted">{t("money.add_payment")}: <Link href="/customers">{t("menu.customers")}</Link></p>}
          <table>
            <thead><tr><th>#</th><th>{t("common.date")}</th><th>{t("orders.customer")}</th><th>{t("money.method")}</th><th>{t("invoice.number")}</th><th className="right">{t("common.amount")}</th></tr></thead>
            <tbody>{(pay.data ?? []).map((p) => (
              <tr key={p.id}><td className="small">{p.number}</td><td>{fmtDate(p.paid_on)}</td><td>{p.customers?.name}</td>
                <td>{t(`method.${p.method}` as never)}{p.reference ? <div className="small muted">{p.reference}</div> : null}</td>
                <td className="small">{p.invoices?.number}</td><td className="right"><Money minor={p.amount_minor} currency={p.currency} /></td></tr>))}</tbody>
          </table>
        </div>
      )}
      {exp && (
        <>
          {write && (
            <div className="card">
              <h2>{t("money.add_expense")}</h2>
              <form action={addExpense}>
                <RequestKey />
                <div className="form-grid">
                  <div className="field"><label>{t("common.date")}</label><input type="date" name="spent_on" defaultValue={todayLocal()} /></div>
                  <div className="field"><label>{t("money.category")}</label>
                    <input name="category" list="cats" required /><datalist id="cats">{CATEGORIES.map((x) => <option key={x} value={x} />)}</datalist></div>
                  <div className="field"><label>{t("money.description")}</label><input name="description" /></div>
                  <div className="field"><label>{t("common.amount")} ({me.branch.currency})</label><input name="amount" inputMode="decimal" required /></div>
                </div>
                <SubmitButton className="btn accent">{t("money.add_expense")}</SubmitButton>
              </form>
            </div>
          )}
          <div className="card table-wrap"><table>
            <thead><tr><th>{t("common.date")}</th><th>{t("money.category")}</th><th>{t("money.description")}</th><th className="right">{t("common.amount")}</th></tr></thead>
            <tbody>{(exp.data ?? []).map((e) => (
              <tr key={e.id}><td>{fmtDate(e.spent_on)}</td><td>{e.category}</td><td>{e.description}</td><td className="right"><Money minor={e.amount_minor} currency={e.currency} /></td></tr>))}</tbody>
          </table></div>
        </>
      )}
    </Shell>
  );
}
