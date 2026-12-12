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
import { addExpense, cancelExpense, editExpense, setExpensePhoto, undoPayment } from "./actions";
import { PhotoInput } from "@/components/PhotoInput";
import { methodWithRef } from "@/lib/payments";
import { Forecast } from "./Forecast";
import { Mpesa } from "./Mpesa";

const CATEGORIES = ["Transport", "Fuel", "Rent", "Wages", "Loading", "Phone and internet", "Repairs", "Other"];

export default async function MoneyPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx();
  const { t, me } = c;
  const tabs = moneyTabs(me);
  if (!tabs.invoices && !tabs.payments && !tabs.expenses && !tabs.forecast && !tabs.mpesa) redirect(`/?err=${encodeURIComponent("You do not have access to money. Ask the owner if you need it.")}`);
  const sp = await searchParams;
  const tab = (["invoices", "payments", "expenses", "forecast", "mpesa"] as const).find((x) => x === one(sp.tab) && tabs[x])
    ?? (tabs.invoices ? "invoices" : tabs.payments ? "payments" : tabs.expenses ? "expenses" : tabs.forecast ? "forecast" : "mpesa");
  // payments search: payment number or transaction reference (characters that break the filter are dropped)
  const q = (one(sp.q) || "").trim().slice(0, 60).replace(/[%,()"\\_*]/g, "");
  const write = ["owner", "sales_clerk"].includes(me.role);
  const showCancelled = one(sp.cancelled) === "1";
  const sb = await supabaseServer();
  const b = me.branch.id;
  let invQ = sb.from("invoice_status").select("*").eq("branch_id", b).order("issued_on", { ascending: false }).limit(100);
  if (!showCancelled) invQ = invQ.eq("is_void", false);
  let expQ = sb.from("expenses").select("*").eq("branch_id", b).order("spent_on", { ascending: false }).limit(100);
  if (!showCancelled) expQ = expQ.is("cancelled_at", null);
  let payQ = sb.from("customer_payments").select("*, customers(name), invoices(number)").eq("branch_id", b).order("paid_on", { ascending: false }).limit(100);
  if (q) payQ = payQ.or(`number.ilike.%${q}%,reference.ilike.%${q}%,reference.ilike.%${q.replace(/\s/g, "")}%`);
  const [inv, pay, exp, custs] = await Promise.all([
    tab === "invoices" ? invQ : null,
    tab === "payments" ? payQ : null,
    tab === "expenses" ? expQ : null,
    tab === "invoices" ? sb.from("customers").select("id, name").eq("branch_id", b) : null,
  ]);
  const { count: cancelledCount } = tab === "invoices"
    ? await sb.from("invoice_status").select("invoice_id", { count: "exact", head: true }).eq("branch_id", b).eq("is_void", true)
    : tab === "expenses"
      ? await sb.from("expenses").select("id", { count: "exact", head: true }).eq("branch_id", b).not("cancelled_at", "is", null)
      : { count: 0 };
  const toggle = (cancelledCount ?? 0) > 0 && (
    <p className="small" style={{ marginTop: 10 }}>
      {showCancelled
        ? <Link href={`/money?tab=${tab}`}>Hide cancelled</Link>
        : <Link href={`/money?tab=${tab}&cancelled=1`}>Show cancelled ({cancelledCount})</Link>}
    </p>
  );
  const undone = new Set((pay?.data ?? []).map((p) => p.reverses_payment_id).filter(Boolean));
  const cname = new Map((custs?.data ?? []).map((x) => [x.id, x.name]));
  return (
    <Shell ctx={c} title={t("money.title")} back="/">
      <Flash sp={sp} />
      {me.role === "accountant" && <div className="notice info">{t("common.read_only")}</div>}
      <div className="row" style={{ marginBottom: 12 }}>
        {(["invoices", "payments", "expenses", "forecast", "mpesa"] as const).filter((x) => tabs[x]).map((x) => (
          <Link key={x} href={`/money?tab=${x}`} className={`btn small ${tab === x ? "" : "secondary"}`}>{t(`money.${x}`)}</Link>
        ))}
      </div>
      {inv && (
        <div className="card table-wrap"><table>
          <thead><tr><th>{t("invoice.number")}</th><th>{t("common.date")}</th><th>{t("orders.customer")}</th><th>Due</th><th className="right">{t("common.total")}</th><th className="right">{t("invoice.open")}</th></tr></thead>
          <tbody>{(inv.data ?? []).map((i) => (
            <tr key={i.invoice_id}>
              <td><Link href={`/invoices/${i.invoice_id}`}>{i.number}</Link>{i.is_void && <> <span className="badge warn">Cancelled</span></>}</td><td>{fmtDate(i.issued_on)}</td>
              <td>{write ? <Link href={`/customers/${i.customer_id}`}>{cname.get(i.customer_id)}</Link> : cname.get(i.customer_id) ?? ""}</td>
              <td className="nowrap">{i.is_void || Number(i.open_minor) <= 0 ? "" : <>{fmtDate(i.due_on ?? i.issued_on)}{i.is_overdue && <> <span className="badge bad">Overdue</span></>}</>}</td>
              <td className="right"><Money minor={i.total_minor} currency={i.currency} /></td>
              <td className="right">{i.is_void ? "—" : Number(i.open_minor) > 0 ? <span className="badge warn"><Money minor={i.open_minor} currency={i.currency} /></span> : <span className="badge ok">{t("invoice.paid")}</span>}</td>
            </tr>))}</tbody>
        </table>{toggle}</div>
      )}
      {pay && (
        <div className="card table-wrap">
          {write && <p className="small muted">{t("money.add_payment")}: <Link href="/customers">{t("menu.customers")}</Link></p>}
          <form className="row" role="search" style={{ gap: 6, marginBottom: 8 }}>
            <input type="hidden" name="tab" value="payments" />
            <input name="q" defaultValue={q} placeholder={t("money.search_payments")} style={{ flex: 1 }} />
            <button className="btn small" type="submit">Search</button>
            {q && <Link className="btn small secondary" href="/money?tab=payments">Clear</Link>}
          </form>
          {q && (pay.data ?? []).length === 0 && <p className="muted small">Nothing found for “{q}”.</p>}
          <table>
            <thead><tr><th>#</th><th>{t("common.date")}</th><th>{t("orders.customer")}</th><th>{t("money.method")}</th><th>{t("invoice.number")}</th><th className="right">{t("common.amount")}</th>{write && <th></th>}</tr></thead>
            <tbody>{(pay.data ?? []).map((p) => (
              <tr key={p.id}><td className="small">{p.number}{undone.has(p.id) && <> <span className="badge warn">Undone</span></>}</td><td>{fmtDate(p.paid_on)}</td><td>{p.customers?.name}</td>
                <td>{t(`method.${p.method}` as never)}{p.reference ? <div className="small muted" title={methodWithRef(p.method, p.reference)}>{p.reference}</div> : null}</td>
                <td className="small">{p.invoices?.number}</td><td className="right"><Money minor={p.amount_minor} currency={p.currency} /></td>
                {write && <td>{Number(p.amount_minor) > 0 && !undone.has(p.id) && (
                  <details><summary className="small">Undo</summary>
                    <form action={undoPayment} style={{ minWidth: 220 }}>
                      <input type="hidden" name="payment_id" value={p.id} />
                      <p className="small muted">Typed by mistake? A minus row is added and the amount is open again. Nothing is deleted.</p>
                      <div className="field"><label>Reason</label><input name="reason" required placeholder="Wrong customer, typed twice…" /></div>
                      <SubmitButton className="btn small secondary">Undo payment</SubmitButton>
                    </form></details>)}</td>}
              </tr>))}</tbody>
          </table>
        </div>
      )}
      {tab === "mpesa" && <Mpesa me={me} all={one(sp.all) === "1"} />}
      {tab === "forecast" && <Forecast me={me} start={one(sp.start) ?? ""} late={one(sp.set) === "1" ? one(sp.late) === "1" : true} />}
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
                <PhotoInput />
                <SubmitButton className="btn accent">{t("money.add_expense")}</SubmitButton>
              </form>
            </div>
          )}
          <div className="card table-wrap"><table>
            <thead><tr><th>{t("common.date")}</th><th>{t("money.category")}</th><th>{t("money.description")}</th><th className="right">{t("common.amount")}</th>{write && <th></th>}</tr></thead>
            <tbody>{(exp.data ?? []).map((e) => {
              const mine = me.role === "owner" || e.created_by === me.id;
              return (
              <tr key={e.id} style={e.cancelled_at ? { opacity: 0.6 } : undefined}>
                <td>{fmtDate(e.spent_on)}</td>
                <td>{e.category}{e.cancelled_at && <> <span className="badge warn">Cancelled</span></>}</td>
                <td>{e.description}{e.receipt_photo_path && <> <a className="small" href={`/money/photo/${e.id}`} target="_blank" rel="noreferrer">📷 Receipt</a></>}{e.cancelled_at && <div className="small muted">Cancelled: {e.cancel_reason}</div>}</td>
                <td className="right">{e.cancelled_at ? <s><Money minor={e.amount_minor} currency={e.currency} /></s> : <Money minor={e.amount_minor} currency={e.currency} />}</td>
                {write && <td>{!e.cancelled_at && mine && (
                  <details><summary className="small">Change</summary>
                    <form action={editExpense} style={{ minWidth: 220 }}>
                      <input type="hidden" name="expense_id" value={e.id} />
                      <div className="field"><label>{t("common.date")}</label><input type="date" name="spent_on" defaultValue={e.spent_on} /></div>
                      <div className="field"><label>{t("money.category")}</label><input name="category" list="cats" defaultValue={e.category} required /></div>
                      <div className="field"><label>{t("money.description")}</label><input name="description" defaultValue={e.description ?? ""} /></div>
                      <div className="field"><label>{t("common.amount")}</label><input name="amount" inputMode="decimal" defaultValue={(Number(e.amount_minor) / 100).toFixed(2)} required /></div>
                      <SubmitButton className="btn small">{t("common.save")}</SubmitButton>
                    </form>
                    <form action={setExpensePhoto} style={{ marginTop: 10 }}>
                      <input type="hidden" name="expense_id" value={e.id} />
                      <PhotoInput label={e.receipt_photo_path ? "Replace the receipt photo" : "Add a receipt photo"} />
                      <SubmitButton className="btn small secondary">Save photo</SubmitButton>
                    </form>
                    <form action={cancelExpense} style={{ marginTop: 10 }}>
                      <input type="hidden" name="expense_id" value={e.id} />
                      <div className="field"><label>Reason for cancelling</label><input name="reason" required placeholder="Typed twice, wrong branch…" /></div>
                      <SubmitButton className="btn small secondary">Cancel expense</SubmitButton>
                    </form></details>)}</td>}
              </tr>);
            })}</tbody>
          </table>{toggle}</div>
        </>
      )}
    </Shell>
  );
}
