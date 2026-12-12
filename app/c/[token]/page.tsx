import { QtyInput } from "@/components/QtyInput";
import { SubmitButton } from "@/components/SubmitButton";
import { RequestKey } from "@/components/RequestKey";
import type { Metadata } from "next";
import { ProductArt } from "@/components/ProductArt";
import { BrandColors, LangSwitch, Logo } from "@/components/Shell";
import { publicBrand } from "@/lib/company-server";
import { HENIX_BRAND } from "@/lib/company";
import { getLocale, getT } from "@/lib/session";
import { one, type SP } from "@/lib/flash";
import { fmtDate, todayLocal } from "@/lib/format";
import { clientIp } from "@/lib/ip";
import { formatMinor } from "@/lib/money";
import { waLink } from "@/lib/phone";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { againLines, type LastOrder } from "@/lib/reorder";
import { COMPLAINT_KINDS, KIND_LABEL } from "@/lib/lab";
import { customerComplaint, customerOrder } from "./actions";
import { debitCredit, KIND_LABEL as ST_LABEL, rowDetail, type StatementRow } from "@/lib/statement";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const daysBefore = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  return { title: `My ${(await publicBrand("customer", (await params).token)).short_name} page`, robots: { index: false, follow: false } };
}

type Prod = { id: string; name: string; bag_size_kg: number; price_minor: number; currency: string; stock: "in" | "low" | "out";
  tiers?: { min_bags: number; price_minor: number }[] };
type View = {
  customer: { name: string; phone: string | null; location: string | null; whatsapp_confirmed: boolean };
  branch: { code: string; name: string; currency: string; address: string | null; phone: string | null; whatsapp: string | null };
  products: Prod[];
  orders: { number: string; status: string; ordered_at: string; currency: string; total_minor: number; link: string | null }[];
};
type Account = {
  currency: string; balance_minor: number; credit_limit_minor: number | null; available_minor: number | null;
  invoices: { number: string; issued_on: string; due_on: string; total_minor: number; open_minor: number; overdue: boolean }[];
  payments: { number: string; paid_on: string; amount_minor: number; method: string; invoice: string | null }[];
};

export default async function CustomerHome({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: SP }) {
  const { token } = await params;
  const sp = await searchParams;
  const [t, locale] = [await getT(), await getLocale()];
  const METHOD: Record<string, string> = { cash: t("method.cash"), mobile_money: t("method.mobile_money"), bank: t("method.bank"),
    evc_plus: t("method.evc_plus"), zaad: t("method.zaad"), edahab: t("method.edahab"), mpesa: t("method.mpesa") };
  const statusWord = (st: string) => (st === "loaded" ? t("c.on_the_way") : ["new", "confirmed", "delivered", "paid", "cancelled"].includes(st) ? t(`status.${st}` as never) : st);
  const admin = supabaseAdmin();
  const { data: allowed } = await admin.rpc("rate_limit_hit", { p_key: `cust-view:${await clientIp()}`, p_max: 120, p_window_seconds: 600 });
  const { data } = allowed ? await admin.rpc("public_customer_page", { p_token: token }) : { data: null };
  const v = data as View | null;
  const brand = allowed ? await publicBrand("customer", token) : HENIX_BRAND;
  const H = brand.short_name;
  // the last order (to order again) and, for resellers, their account; both only for this token
  const [{ data: lastData }, { data: accData }] = v
    ? await Promise.all([admin.rpc("public_customer_last_order", { p_token: token }), admin.rpc("public_customer_account", { p_token: token })])
    : [{ data: null }, { data: null }];
  const again = v ? againLines(lastData as LastOrder | null, v.products) : null;
  const acc = accData as Account | null;
  const { data: lotData } = v ? await admin.rpc("public_customer_lots", { p_token: token }) : { data: null };
  const myLots = (lotData ?? []) as { lot_id: string; lot_no: string; product: string; bags: number; last_at: string }[];
  // the customer's own statement: only on a staff-made page (the database returns nothing otherwise)
  const sTo = DAY.test(one(sp.to) ?? "") ? one(sp.to)! : todayLocal();
  const sFrom = DAY.test(one(sp.from) ?? "") ? one(sp.from)! : daysBefore(sTo, 90);
  const { data: stData } = v ? await admin.rpc("public_customer_statement", { p_token: token, p_from: sFrom, p_to: sTo }) : { data: null };
  const st = (stData ?? []) as StatementRow[];
  const header = (name?: string) => (
    <header className="shop-top"><BrandColors brand={brand} /><div className="shop-top-row"><Logo brand={brand} />{name && <span className="shop-loc">📍 {name}</span>}<LangSwitch locale={locale} t={t} /></div></header>
  );
  if (!allowed) return <div className="shop">{header()}<main style={{ maxWidth: 560 }}><div className="notice warn">{t("c.busy")}</div></main></div>;
  if (!v) return <div className="shop">{header()}<main style={{ maxWidth: 560 }}><div className="notice warn">{t("c.invalid")}</div></main></div>;

  const { customer: me, branch: b } = v;
  const connectText = t("c.connect_text", { branch: b.name, name: me.name });
  return (
    <div className="shop">
      {header(b.name)}
      <main style={{ maxWidth: 640 }}>
        {one(sp.welcome) && <div className="notice ok">{t("c.welcome")}</div>}
        {one(sp.err) && <div className="notice warn">{one(sp.err)}</div>}
        {one(sp.ok) && <div className="notice ok">{one(sp.ok)}</div>}
        <section className="shop-hero">
          <h1>{t("c.hello", { name: me.name })}</h1>
          <p>{t("c.intro")}{me.phone ? ` (${me.phone})` : ""}</p>
        </section>

        {!me.whatsapp_confirmed && b.whatsapp && (
          <div className="card">
            <h2>{t("c.connect_title")}</h2>
            <p className="small">{t("c.connect_help")}</p>
            <a className="btn wa block" target="_blank" rel="noreferrer" href={waLink(b.whatsapp, connectText)}>{t("c.connect_btn")}</a>
          </div>
        )}
        {me.whatsapp_confirmed && <div className="notice ok">{t("c.connected")}</div>}

        {again && again.lines.length > 0 && (
          <form action={customerOrder} className="card" id="again">
            <RequestKey />
            <input type="hidden" name="token" value={token} />
            <input type="hidden" name="again" value="1" />
            <h2>{t("c.again_title")}</h2>
            <p className="small muted">{t("c.again_help", { number: (lastData as LastOrder).number, date: fmtDate((lastData as LastOrder).ordered_at) })}</p>
            {again.lines.map(({ product: p, bags }) => (
              <div className="row between" key={p.id} style={{ padding: "8px 0", borderBottom: "1px solid var(--line, #e5e7eb)" }}>
                <div style={{ flex: 1 }}>
                  <b>{p.name}</b>
                  <div className="small muted">{t("c.per_bag", { price: formatMinor(p.price_minor, p.currency) })}{p.stock === "low" && ` · ${t("c.few_left")}`}</div>
                </div>
                <input type="hidden" name="product_id" value={p.id} />
                <QtyInput name={`bags_${p.id}`} defaultValue={bags} label={t("c.bags_of", { name: p.name })} />
              </div>
            ))}
            {again.gone.length > 0 && <p className="small muted">{t("c.not_available", { what: again.gone.join(", ") })}</p>}
            <input type="hidden" name="how" value="delivery" />
            <SubmitButton className="btn accent block" pendingText={t("c.sending")}>{t("c.send_again")}</SubmitButton>
            <p className="small muted" style={{ marginTop: 8 }}>{t("c.confirm_note")}</p>
          </form>
        )}

        {acc && (
          <div className="card" id="account">
            <h2>{t("c.account")}</h2>
            <div className="tiles">
              <div className="tile"><small>{t("c.i_owe")}</small><span className="big">{formatMinor(acc.balance_minor, acc.currency)}</span></div>
              <div className="tile"><small>{t("c.credit_limit")}</small><span className="big">{acc.credit_limit_minor == null ? t("c.not_set") : formatMinor(acc.credit_limit_minor, acc.currency)}</span></div>
              {acc.available_minor != null && <div className="tile"><small>{t("c.credit_left")}</small><span className="big">{formatMinor(acc.available_minor, acc.currency)}</span></div>}
            </div>
            <h3 style={{ marginTop: 12 }}>{t("c.open_invoices")}</h3>
            {acc.invoices.length === 0 ? <p className="small muted">{t("c.no_open")}</p> : (
              <table className="small"><thead><tr><th>{t("invoice.title")}</th><th>{t("c.due")}</th><th className="right">{t("c.open")}</th></tr></thead><tbody>
                {acc.invoices.map((i) => (
                  <tr key={i.number}>
                    <td>{i.number}<div className="muted">{fmtDate(i.issued_on)}</div></td>
                    <td>{fmtDate(i.due_on)}{i.overdue && <> <span className="badge bad">{t("c.past_due")}</span></>}</td>
                    <td className="right">{formatMinor(i.open_minor, acc.currency)}<div className="muted">{t("c.of", { amount: formatMinor(i.total_minor, acc.currency) })}</div></td>
                  </tr>
                ))}
              </tbody></table>
            )}
            <h3 style={{ marginTop: 12 }}>{t("c.payments")}</h3>
            {acc.payments.length === 0 ? <p className="small muted">{t("c.no_payments")}</p> : (
              <table className="small"><tbody>
                {acc.payments.map((p) => (
                  <tr key={p.number}>
                    <td>{p.number}{p.invoice && <div className="muted">{t("c.for", { what: p.invoice })}</div>}</td>
                    <td>{fmtDate(p.paid_on)}</td>
                    <td>{METHOD[p.method] ?? p.method}</td>
                    <td className="right">{formatMinor(p.amount_minor, acc.currency)}</td>
                  </tr>
                ))}
              </tbody></table>
            )}
            <p className="small muted" style={{ marginTop: 8 }}>{t("c.wrong")}</p>
          </div>
        )}

        <form action={customerOrder} className="card" id="order">
          <RequestKey />
          <h2>{t("c.new_order")}</h2>
          <input type="hidden" name="token" value={token} />
          {v.products.map((p) => (
            <div className="row between" key={p.id} style={{ padding: "8px 0", borderBottom: "1px solid var(--line, #e5e7eb)" }}>
              <ProductArt name={p.name} kg={p.bag_size_kg} size={48} />
              <div style={{ flex: 1 }}>
                <b>{p.name}</b>
                <div className="small muted">{t("c.kg_bag", { price: formatMinor(p.price_minor, p.currency), kg: Number(p.bag_size_kg) })}
                  {(p.tiers ?? []).map((x) => <span key={x.min_bags}> · {x.min_bags}+ {t("common.bags")}: {formatMinor(x.price_minor, p.currency)}</span>)}
                  {p.stock === "low" && ` · ${t("c.few_left")}`}{p.stock === "out" && ` · ${t("c.sold_out")}`}</div>
              </div>
              {p.stock !== "out" && (<>
                <input type="hidden" name="product_id" value={p.id} />
                <QtyInput name={`bags_${p.id}`} label={t("c.bags_of", { name: p.name })} />
              </>)}
            </div>
          ))}
          <div className="field" style={{ marginTop: 12 }}><label>{t("c.how")}</label>
            <select name="how" defaultValue="delivery"><option value="delivery">{t("c.deliver")}{me.location ? ` (${me.location})` : ""}</option><option value="pickup">{t("c.pickup")}</option></select></div>
          <div className="field"><label>{t("c.message")}</label><input name="note" maxLength={300} placeholder={t("c.message_eg")} /></div>
          <SubmitButton className="btn accent block">{t("c.send")}</SubmitButton>
          <p className="small muted" style={{ marginTop: 8 }}>{t("c.pay_note")}</p>
        </form>

        <div className="card">
          <h2>{t("c.my_orders")}</h2>
          {v.orders.length === 0 ? <p className="small muted">{t("c.no_orders")}</p> : (
            <table className="small"><tbody>
              {v.orders.map((o) => (
                <tr key={o.number}>
                  <td>{o.link ? <a href={`/o/${o.link}`}>{o.number}</a> : o.number}</td>
                  <td>{fmtDate(o.ordered_at)}</td>
                  <td>{statusWord(o.status)}</td>
                  <td className="right">{formatMinor(o.total_minor, o.currency)}</td>
                </tr>
              ))}
            </tbody></table>
          )}
        </div>
        {myLots.length > 0 && (
          <div className="card" id="complaint">
            <h2>{t("c.deliveries")}</h2>
            <p className="small muted">{t("c.deliveries_help")}</p>
            <table className="small"><tbody>
              {myLots.map((l) => (
                <tr key={l.lot_id}><td>{l.product}</td><td>{t("c.lot", { lot: l.lot_no })}</td><td>{t("c.bags_on", { n: l.bags, date: fmtDate(l.last_at) })}</td>
                  <td className="right"><a href={`/c/${token}/certificate/${l.lot_id}`} target="_blank" rel="noreferrer">{t("c.certificate")}</a></td></tr>
              ))}
            </tbody></table>
            <form action={customerComplaint} style={{ marginTop: 12 }}>
              <h3>{t("c.report")}</h3>
              <input type="hidden" name="token" value={token} />
              <div className="field"><label>{t("c.which")}</label>
                <select name="lot_id" required>{myLots.map((l) => <option key={l.lot_id} value={l.lot_id}>{t("c.lot_option", { product: l.product, lot: l.lot_no })}</option>)}</select></div>
              <div className="field"><label>{t("c.kind")}</label>
                <select name="kind" defaultValue="quality">{COMPLAINT_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></div>
              <div className="field"><label>{t("c.what_wrong")}</label><textarea name="note" required minLength={3} maxLength={1000} rows={3} /></div>
              <SubmitButton className="btn block">{t("c.send_henix")}</SubmitButton>
            </form>
          </div>
        )}
        {st.length >= 2 && (
          <div className="card" id="statement">
            <h2>{t("c.statement")}</h2>
            <form className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "end", marginBottom: 8 }} action={`/c/${token}#statement`}>
              <div className="field" style={{ marginBottom: 0 }}><label>{t("common.from")}</label><input type="date" name="from" defaultValue={sFrom} /></div>
              <div className="field" style={{ marginBottom: 0 }}><label>{t("common.to")}</label><input type="date" name="to" defaultValue={sTo} /></div>
              <button className="btn small secondary" type="submit">{t("common.show")}</button>
            </form>
            <table className="small"><tbody>
              <tr><td>{fmtDate(st[0].entry_date)}</td><td><b>{ST_LABEL.opening}</b></td><td></td><td className="right"><b>{formatMinor(st[0].balance_minor, st[0].currency)}</b></td></tr>
              {st.slice(1, -1).map((r) => {
                const { debit, credit } = debitCredit(r);
                return (
                  <tr key={`${r.line}-${r.number}`}>
                    <td className="nowrap">{fmtDate(r.entry_date)}</td>
                    <td>{ST_LABEL[r.kind] ?? r.kind} {r.number}<div className="muted">{rowDetail(r)}</div></td>
                    <td className="right">{debit ? `+${formatMinor(debit, r.currency)}` : `-${formatMinor(credit, r.currency)}`}</td>
                    <td className="right">{formatMinor(r.balance_minor, r.currency)}</td>
                  </tr>
                );
              })}
              <tr><td>{fmtDate(st[st.length - 1].entry_date)}</td><td><b>{ST_LABEL.closing}</b></td><td></td>
                <td className="right"><b>{formatMinor(st[st.length - 1].balance_minor, st[st.length - 1].currency)}</b></td></tr>
            </tbody></table>
            <p className="small muted" style={{ marginTop: 6 }}>{t("c.statement_help")}</p>
          </div>
        )}
        <footer className="shop-foot">
          {brand.name} {b.name}{b.address ? ` · ${b.address}` : ""}{b.phone ? ` · ${b.phone}` : ""}
          {b.whatsapp && <> · <a target="_blank" rel="noreferrer" href={waLink(b.whatsapp, t("c.wa_hello", { branch: b.name, name: me.name }))}>{t("c.wa_us")}</a></>}
        </footer>
      </main>
    </div>
  );
}
