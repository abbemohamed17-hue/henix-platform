import { SharePdf } from "@/components/SharePdf";
import { WaSend } from "@/components/WaSend";
import Link from "next/link";
import { Flash, Money, Shell } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { pname } from "@/lib/format";
import { formatMinor } from "@/lib/money";
import { methodsFor } from "@/lib/payments";
import { ctx } from "@/lib/session";
import { signDoc } from "@/lib/sign";
import { supabaseServer } from "@/lib/supabase/server";
import { offlineLabels } from "@/components/offline/labels";
import { Basket } from "./Basket";
import { loadTerms } from "@/lib/credit-server";
import { creditLabels } from "@/lib/credit";

export default async function CounterPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "sales_clerk"] });
  const { t, me } = c;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const done = one(sp.done);
  if (done) {
    const { data: o } = await sb.from("orders").select("number, customers(name, phone, is_walk_in)").eq("id", done).maybeSingle();
    const { data: inv } = await sb.from("invoice_status").select("*").eq("order_id", done).maybeSingle();
    const cust = o?.customers as { name: string; phone: string | null; is_walk_in: boolean } | undefined;
    return (
      <Shell ctx={c} title={t("counter.title")} back="/">
        {inv && (
          <div className="card">
            <div className="notice ok">{t("counter.done", { number: inv.number })}</div>
            <p style={{ fontSize: "1.4rem" }}><b><Money minor={inv.total_minor} currency={inv.currency} /></b> {Number(inv.open_minor) > 0 && (Number(inv.paid_minor) > 0
              ? <span className="badge warn">{t("counter.paid_left", { paid: formatMinor(inv.paid_minor, inv.currency), left: formatMinor(inv.open_minor, inv.currency) })}</span>
              : <span className="badge warn">{t("counter.credit")}</span>)}</p>
            <div className="row">
              <Link className="btn secondary" href={`/invoices/${inv.invoice_id}?kind=receipt`}>{t("counter.open_receipt")}</Link>
              <Link className="btn secondary" href={`/invoices/${inv.invoice_id}`}>{t("counter.open_invoice")}</Link>
              <Link className="btn accent" href="/counter">{t("counter.new_sale")}</Link>
            </div>
            <h2 style={{ marginTop: 16 }}>{t("counter.send_title")}</h2>
            <SharePdf url={`/api/pdf/receipt/${inv.invoice_id}`} filename={inv.number} label={t("counter.send_pdf")} />
            <p className="small muted" style={{ marginTop: 12 }}>{t("common.or_link")}</p>
            <WaSend phone={cust?.is_walk_in ? null : cust?.phone}
              text={t("receiptpdf.message", { branch: me.branch.name, number: inv.number, total: formatMinor(inv.total_minor, inv.currency), url: signDoc("receipt", inv.invoice_id) })} />
          </div>
        )}
      </Shell>
    );
  }
  const [{ data: stock }, { data: prices }, { data: customers }, terms] = await Promise.all([
    sb.from("stock_available").select("*").eq("branch_id", me.branch.id).order("name"),
    sb.from("current_prices").select("*").eq("branch_id", me.branch.id),
    sb.from("customers").select("id, name").eq("branch_id", me.branch.id).eq("is_walk_in", false).eq("is_active", true).order("name"),
    loadTerms(sb, me.branch.id),
  ]);
  const products = (stock ?? []).flatMap((s) => {
    const p = prices?.find((x) => x.product_id === s.product_id);
    if (!p) return [];
    const word = s.available_bags <= 0 ? t("stock.out") : s.available_bags <= s.reorder_level_bags ? t("stock.low_word") : t("stock.in");
    return [{ id: s.product_id, name: pname(s, c.locale), kg: Number(s.bag_size_kg), price_minor: Number(p.price_minor), currency: p.currency,
      available: s.available_bags, stockWord: `${word} (${s.available_bags})`, low: s.available_bags <= s.reorder_level_bags }];
  });
  const labels = {
    basket: t("counter.basket"), empty: t("counter.empty"), total: t("common.total"), bags: t("common.bags"),
    customer: t("counter.customer"), walk_in: t("customers.walk_in"), method: t("counter.method"),
    cash: t("method.cash"), mobile_money: t("method.mobile_money"), bank: t("method.bank"), credit: t("counter.credit"),
    evc_plus: t("method.evc_plus"), zaad: t("method.zaad"), edahab: t("method.edahab"), mpesa: t("method.mpesa"),
    reference: t("counter.reference"), post: t("counter.post"),
    list: t("counter.list"), on_spot: t("counter.on_spot"), pay_within: t("counter.pay_within"), sms_code: t("counter.sms_code"), selling: t("counter.selling"),
    d7: t("counter.days", { n: 7 }), d14: t("counter.days", { n: 14 }), d30: t("counter.days", { n: 30 }),
    // patterns filled in the browser: {amount}, {list}, {price}, {cur}
    discount: t("counter.discount"), price_per_bag: t("counter.price_per_bag"), paid_now: t("counter.paid_now"), left_to_pay: t("counter.left_to_pay"),
  };
  return (
    <Shell ctx={c} title={t("counter.title")} back="/">
      <Flash sp={sp} />
      <Basket products={products} customers={customers ?? []} labels={labels} methods={methodsFor(me.branch.currency)}
        branchId={me.branch.id} userId={me.id} syncedAt={Date.now()} offline={offlineLabels(t)}
        terms={terms} isOwner={me.role === "owner"} creditLabels={creditLabels(t)} />
    </Shell>
  );
}
