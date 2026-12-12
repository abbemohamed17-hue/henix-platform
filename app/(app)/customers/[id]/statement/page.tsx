import { notFound } from "next/navigation";
import { Flash, Money, Shell } from "@/components/Shell";
import { WaSend } from "@/components/WaSend";
import { one, type SP } from "@/lib/flash";
import { appUrl, fmtDate, todayLocal } from "@/lib/format";
import { ctx } from "@/lib/session";
import { debitCredit, KIND_LABEL, rowDetail, statementWhatsappText, type StatementRow } from "@/lib/statement";
import { supabaseServer } from "@/lib/supabase/server";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const daysBefore = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

/** Customer statement for a period: opening balance, every invoice, correction and payment, closing balance. */
export default async function StatementPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "sales_clerk"], perm: "customer_balances" });
  const { t, me } = c;
  const { id } = await params;
  const sp = await searchParams;
  const today = todayLocal();
  const to = DAY.test(one(sp.to) ?? "") ? one(sp.to)! : today;
  const from = DAY.test(one(sp.from) ?? "") ? one(sp.from)! : daysBefore(to, 90);
  const sb = await supabaseServer();
  const [{ data: cust }, { data, error }, { data: page }] = await Promise.all([
    sb.from("customers").select("id, name, phone").eq("id", id).maybeSingle(),
    sb.rpc("customer_statement", { p_customer: id, p_from: from, p_to: to }),
    me.role === "accountant" ? Promise.resolve({ data: null })
      : sb.from("customer_pages").select("token, trusted").eq("customer_id", id).maybeSingle(),
  ]);
  if (!cust) notFound();
  const rows = (data ?? []) as StatementRow[];
  const open = rows[0], close = rows[rows.length - 1];
  const cur = open?.currency ?? me.branch.currency;
  const qs = `from=${from}&to=${to}`;
  return (
    <Shell ctx={c} title={`${t("money.statement")}: ${cust.name}`} back={`/customers/${id}`}>
      <Flash sp={sp} />
      <form className="card row" style={{ gap: 8, flexWrap: "wrap", alignItems: "end" }}>
        <div className="field" style={{ marginBottom: 0 }}><label>From</label><input type="date" name="from" defaultValue={from} max={today} /></div>
        <div className="field" style={{ marginBottom: 0 }}><label>To</label><input type="date" name="to" defaultValue={to} max={today} /></div>
        <button className="btn small" type="submit">Show</button>
      </form>
      {error && <div className="notice warn">{/start date/.test(error.message) ? "The start date is after the end date." : "The statement could not be loaded."}</div>}
      {open && close && (
        <>
          <div className="card table-wrap">
            <table className="small">
              <thead><tr><th>{t("common.date")}</th><th>What</th><th className="right">Debit</th><th className="right">Credit</th><th className="right">Balance</th></tr></thead>
              <tbody>
                <tr><td className="nowrap">{fmtDate(open.entry_date)}</td><td><b>{KIND_LABEL.opening}</b></td><td></td><td></td>
                  <td className="right"><b><Money minor={open.balance_minor} currency={cur} /></b></td></tr>
                {rows.slice(1, -1).map((r) => {
                  const { debit, credit } = debitCredit(r);
                  return (
                    <tr key={`${r.line}-${r.number}`}>
                      <td className="nowrap">{fmtDate(r.entry_date)}</td>
                      <td>{KIND_LABEL[r.kind] ?? r.kind} <span className="muted">{r.number}</span><div className="small muted">{rowDetail(r)}</div></td>
                      <td className="right">{debit ? <Money minor={debit} currency={cur} /> : ""}</td>
                      <td className="right">{credit ? <Money minor={credit} currency={cur} /> : ""}</td>
                      <td className="right"><Money minor={r.balance_minor} currency={cur} /></td>
                    </tr>
                  );
                })}
                <tr><td className="nowrap">{fmtDate(close.entry_date)}</td><td><b>{KIND_LABEL.closing}</b></td>
                  <td colSpan={2} className="right small muted">change <Money minor={close.amount_minor} currency={cur} /></td>
                  <td className="right"><b><Money minor={close.balance_minor} currency={cur} /></b></td></tr>
              </tbody>
            </table>
            {rows.length === 2 && <p className="small muted">No invoices or payments in this period.</p>}
          </div>
          <div className="card">
            <div className="row" style={{ gap: 8, marginBottom: 10 }}>
              <a className="btn secondary" href={`/api/pdf/statement/${id}?${qs}`} target="_blank" rel="noreferrer">PDF</a>
              <a className="btn secondary" href={`/api/pdf/statement/${id}?${qs}&download=1`}>Download</a>
            </div>
            <WaSend phone={cust.phone} label="Send statement on WhatsApp" text={statementWhatsappText({
              customer: cust.name, branch: me.branch.name, from: fmtDate(from), to: fmtDate(to), currency: cur,
              opening: Number(open.balance_minor), closing: Number(close.balance_minor),
              pageUrl: page?.trusted ? `${appUrl()}/c/${page.token}?from=${from}&to=${to}#statement` : null,
            })} />
            <p className="small muted" style={{ marginTop: 6 }}>The message has the totals{page?.trusted ? " and the customer's own page, where they see the full statement" : ""}. To send the PDF, download it and attach it in WhatsApp.</p>
          </div>
        </>
      )}
    </Shell>
  );
}
