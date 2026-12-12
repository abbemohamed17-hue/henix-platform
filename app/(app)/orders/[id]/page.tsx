import { SharePdf } from "@/components/SharePdf";
import { WaSend } from "@/components/WaSend";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PaymentForm } from "@/components/PaymentForm";
import { Flash, Money, Shell, StatusSteps } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { fmtDateTime, pname } from "@/lib/format";
import { confirmationText, invoiceText, statusLinkUrl, total } from "@/lib/orders";
import { waLink } from "@/lib/phone";
import { LoggedLink } from "@/components/LoggedLink";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { QtyInput } from "@/components/QtyInput";
import { CreditNotice } from "@/components/CreditNotice";
import { creditLabels } from "@/lib/credit";
import { loadTerms } from "@/lib/credit-server";
import { addLine, confirmOrder, correctSale, editDetails, editLine, markDelivered, removeLine, removeOrder } from "../actions";

export default async function OrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "sales_clerk", "storekeeper"], perm: "orders" });
  const { t, me } = c;
  const { id } = await params;
  const sb = await supabaseServer();
  const [{ data: o }, { data: lines }, { data: dispatch }, { data: inv }] = await Promise.all([
    sb.from("orders").select("*, customers(id, name, phone), branches(name)").eq("id", id).maybeSingle(),
    sb.from("order_lines").select("*, products(name, name_so)").eq("order_id", id).order("created_at"),
    sb.from("dispatches").select("*").eq("order_id", id).maybeSingle(),
    sb.from("invoice_status").select("*").eq("order_id", id).maybeSingle(),
  ]);
  if (!o) notFound();
  const sell = ["owner", "sales_clerk"].includes(me.role);
  const { data: drops } = dispatch
    ? await sb.from("delivery_stops").select("id, status, received_by, note, closed_at, closed_via, photo_path, delivery_runs(id, number)")
      .eq("dispatch_id", dispatch.id).order("created_at")
    : { data: [] };
  const { data: seller } = await sb.from("staff_names").select("staff_no, full_name").eq("id", o.sold_by_staff_id).maybeSingle();
  const { data: avail } = await sb.from("stock_available").select("product_id, available_bags").eq("branch_id", o.branch_id);
  const { data: addable } = sell && ["new", "confirmed"].includes(o.status)
    ? await sb.from("stock_available").select("product_id, name").eq("branch_id", o.branch_id).order("name")
    : { data: [] as { product_id: string; name: string }[] };
  const { data: customers } = sell && ["new", "confirmed"].includes(o.status)
    ? await sb.from("customers").select("id, name").eq("branch_id", o.branch_id).eq("is_active", true).order("name").limit(500)
    : { data: [] as { id: string; name: string }[] };
  const [{ data: correctedBy }, { data: corrects }] = await Promise.all([
    sb.from("orders").select("id, number").eq("corrects_order_id", id).maybeSingle(),
    o.corrects_order_id ? sb.from("orders").select("id, number").eq("id", o.corrects_order_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  // credit for confirming: the open balance without this order, plus this order
  const orderTotal = (lines ?? []).reduce((a, l) => a + l.bags * Number(l.unit_price_minor), 0);
  const term = sell && o.status === "new" && !o.credit_override_at ? (await loadTerms(sb, o.branch_id, o.customer_id))[o.customer_id] : undefined;
  const short = o.status === "new" && (lines ?? []).some((l) => (avail?.find((a) => a.product_id === l.product_id)?.available_bags ?? 0) < l.bags);
  const branchName = o.branches?.name ?? me.branch.name;
  const showConfirmWa = sell && ["confirmed", "loaded", "delivered"].includes(o.status);
  const url = showConfirmWa ? await statusLinkUrl(o.id) : null;
  return (
    <Shell ctx={c} title={`${t("orders.number")} ${o.number}`} back="/orders">
      <Flash sp={await searchParams} />
      {o.status !== "cancelled" ? <StatusSteps status={o.status} t={t} /> : <div className="notice warn">{t("status.cancelled")}{o.cancel_reason ? `: ${o.cancel_reason}` : ""}</div>}
      {correctedBy && <div className="notice info">Corrected by order <Link href={`/orders/${correctedBy.id}`}>{correctedBy.number}</Link>.</div>}
      {corrects && <div className="notice info">This order corrects <Link href={`/orders/${corrects.id}`}>{corrects.number}</Link>. Change what was wrong, then confirm and send it out again.</div>}
      <div className="card">
        <div className="row between">
          <div>
            <div><b><Link href={`/customers/${o.customers?.id}`}>{o.customers?.name}</Link></b> <span className="muted small">{o.customers?.phone}</span></div>
            <div className="small muted">{t(`channel.${o.channel}` as never)} · {fmtDateTime(o.ordered_at)} · {t("orders.sold_by")}: {seller?.staff_no} {seller?.full_name}</div>
            {o.note && <div className="small">{o.note}</div>}
          </div>
        </div>
        <table style={{ marginTop: 10 }}>
          <thead><tr><th>{t("common.product")}</th><th className="right">{t("common.bags")}</th><th className="right">{t("common.price")}</th><th className="right">{t("common.total")}</th></tr></thead>
          <tbody>
            {(lines ?? []).map((l) => (
              <tr key={l.id}><td>{pname(l.products, c.locale)}</td><td className="right">{l.bags}</td>
                <td className="right"><Money minor={l.unit_price_minor} currency={l.currency} />
                  {Number(l.unit_price_minor) < Number(l.list_price_minor) && <div className="small muted"><s><Money minor={l.list_price_minor} currency={l.currency} /></s> discount</div>}
                </td>
                <td className="right"><Money minor={l.bags * Number(l.unit_price_minor)} currency={l.currency} /></td></tr>
            ))}
            <tr><td colSpan={3}><b>{t("common.total")}</b></td><td className="right"><b><Money minor={total(lines ?? [])} currency={o.currency} /></b></td></tr>
          </tbody>
        </table>
      </div>
      {sell && (o.status === "new" || o.status === "confirmed") && (
        <details className="card no-print">
          <summary><b>Change the order</b> <span className="muted small">(customer, bags, price, add or remove a product)</span></summary>
          <form action={editDetails} style={{ marginTop: 12 }}>
            <input type="hidden" name="order_id" value={id} />
            <div className="form-grid">
              <div className="field"><label>{t("orders.customer")}</label>
                <select name="customer_id" defaultValue={o.customer_id}>
                  {(customers ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select></div>
              <div className="field"><label>{t("common.note")}</label><input name="note" defaultValue={o.note ?? ""} maxLength={500} /></div>
            </div>
            <button className="btn secondary" type="submit">{t("common.save")}</button>
          </form>
          {(lines ?? []).map((l) => (
            <div key={l.id} style={{ marginTop: 12, borderTop: "1px solid var(--line, #e5e7eb)", paddingTop: 10 }}>
              <div><b>{pname(l.products, c.locale)}</b> <span className="small muted">· list price <Money minor={l.list_price_minor} currency={l.currency} /></span></div>
              <form action={editLine} className="row" style={{ alignItems: "flex-end", marginTop: 6 }}>
                <input type="hidden" name="order_id" value={id} />
                <input type="hidden" name="line_id" value={l.id} />
                <div><label>{t("common.bags")}</label><QtyInput name="bags" defaultValue={l.bags} min={1} max={100000} label={t("common.bags")} /></div>
                <div style={{ width: 120 }}><label>Price per bag</label><input name="price" inputMode="decimal" defaultValue={(Number(l.unit_price_minor) / 100).toFixed(2)} required /></div>
                <button className="btn secondary" type="submit">{t("common.save")}</button>
              </form>
              {(lines ?? []).length > 1 && (
                <form action={removeLine} style={{ marginTop: 6 }}>
                  <input type="hidden" name="order_id" value={id} />
                  <input type="hidden" name="line_id" value={l.id} />
                  <button className="btn small danger" type="submit">Remove {pname(l.products, c.locale)}</button>
                </form>
              )}
            </div>
          ))}
          {(addable ?? []).length > 0 && (
            <form action={addLine} className="row" style={{ alignItems: "flex-end", marginTop: 14, borderTop: "1px solid var(--line, #e5e7eb)", paddingTop: 10 }}>
              <input type="hidden" name="order_id" value={id} />
              <div style={{ flex: 1, minWidth: 160 }}><label>Add a product</label>
                <select name="product_id" required>{(addable ?? []).map((p) => <option key={p.product_id} value={p.product_id}>{p.name}</option>)}</select></div>
              <div><label>{t("common.bags")}</label><QtyInput name="bags" defaultValue={1} min={1} max={100000} label={t("common.bags")} /></div>
              <button className="btn secondary" type="submit">Add</button>
            </form>
          )}
          <p className="small muted" style={{ marginTop: 10 }}>Wrong order altogether? Use "Remove order" below.</p>
        </details>
      )}
      {sell && inv && !inv.is_void && !correctedBy && !["new", "confirmed", "cancelled"].includes(o.status) && (
        <details className="card no-print">
          <summary><b>Correct this sale</b> <span className="muted small">(wrong bags, product, price or customer)</span></summary>
          <p className="small muted" style={{ marginTop: 8 }}>
            Invoice {inv.number} is cancelled, any money paid is given back and the bags go back to stock. A new order opens
            with the same customer, products and prices. Change what was wrong there, then confirm and send it out again.
            Nothing is deleted: the old invoice stays in the history marked cancelled.
          </p>
          <form action={correctSale}>
            <input type="hidden" name="order_id" value={o.id} />
            <div className="field"><label>What was wrong?</label><input name="reason" required placeholder="e.g. 15 bags, not 50" /></div>
            <button className="btn accent" type="submit">Correct this sale</button>
          </form>
        </details>
      )}
      {short && <div className="notice warn">⚠ {t("orders.stock_warning")}</div>}
      {o.credit_override_at && (
        <div className="notice info">Credit: let through by {o.credit_override_by_name ?? "the owner"} on {fmtDateTime(o.credit_override_at)}{o.credit_override_reason ? ` · ${o.credit_override_reason}` : ""}.</div>
      )}

      {sell && (
        <div className="row" style={{ marginBottom: 14 }}>
          {o.status === "new" && (
            <form action={confirmOrder}><input type="hidden" name="order_id" value={o.id} /><input type="hidden" name="customer_id" value={o.customer_id} />
              {term && <CreditNotice n={{ ...term.credit, used: term.credit.used - orderTotal }} extra={orderTotal} currency={o.currency} isOwner={me.role === "owner"} labels={creditLabels(t)} />}
              <button className="btn accent" type="submit">{t("orders.confirm")}</button></form>
          )}
          {o.status === "confirmed" && <Link className="btn accent" href={`/orders/${o.id}/dispatch`}>{t("orders.dispatch")}</Link>}
          {o.status === "loaded" && (
            <form action={markDelivered}><input type="hidden" name="order_id" value={o.id} /><button className="btn" type="submit">{t("orders.delivered")}</button></form>
          )}
          {showConfirmWa && url && (
            <LoggedLink className="btn wa" what="WhatsApp: order confirmation" href={waLink(o.customers?.phone, confirmationText(t, c.locale, o, branchName, lines ?? [], url))}>{t("orders.send_confirmation")}</LoggedLink>
          )}
        </div>
      )}

      {sell && o.status !== "cancelled" && (
        <details className="card no-print" style={{ marginBottom: 14 }}>
          <summary style={{ cursor: "pointer", fontWeight: 600 }}>Remove order</summary>
          <form action={removeOrder} style={{ marginTop: 10 }}>
            <input type="hidden" name="order_id" value={o.id} />
            <p className="small muted">
              {["new", "confirmed"].includes(o.status)
                ? "The order is cancelled and leaves the order list."
                : "The sale is cancelled: the invoice is cancelled, any money paid is refunded and the bags go back to stock. It leaves the order list and the reports."}
            </p>
            <label>Why is it wrong?</label>
            <input name="reason" required placeholder="e.g. wrong customer, typed twice" />
            <label className="row" style={{ alignItems: "center", gap: 8, marginTop: 8 }}>
              <input type="checkbox" name="confirm" value="yes" required style={{ width: "auto" }} /> Yes, remove order {o.number}
            </label>
            <button className="btn danger" type="submit" style={{ marginTop: 10 }}>Remove order</button>
          </form>
        </details>
      )}

      {dispatch && (
        <div className="card">
          <h2>{t("dispatch.title")} {dispatch.number}</h2>
          <div className="small muted">{fmtDateTime(dispatch.dispatched_at)} · {t("dispatch.vehicle")}: {dispatch.vehicle_plate ?? "-"} · {t("dispatch.driver")}: {dispatch.driver_name ?? "-"} {dispatch.driver_phone ?? ""}</div>
          <div className="row" style={{ marginTop: 10 }}>
            <a className="btn small secondary" target="_blank" href={`/api/pdf/delivery-note/${dispatch.id}`}>{t("dispatch.note")} PDF</a>
            {inv && <Link className="btn small" href={`/invoices/${inv.invoice_id}`}>{t("invoice.title")} {inv.number}</Link>}
          </div>
          {(drops ?? []).map((d) => {
            const r = d.delivery_runs as unknown as { id: string; number: string } | null;
            return (
              <p key={d.id} className="small" style={{ marginTop: 8 }}>
                Trip <Link href={`/deliveries/${r?.id}`}>{r?.number}</Link>:{" "}
                <span className={`badge ${d.status === "delivered" ? "ok" : d.status === "failed" ? "warn" : ""}`}>
                  {d.status === "delivered" ? "Delivered" : d.status === "failed" ? "Not delivered" : "On a trip"}</span>
                {d.received_by ? ` · received by ${d.received_by}` : ""}{d.note ? ` · ${d.note}` : ""}
                {d.closed_at ? ` · ${fmtDateTime(d.closed_at)}` : ""}{d.closed_via === "link" ? " (driver link)" : ""}
                {d.photo_path ? <> · <a href={`/deliveries/photo/${d.id}`} target="_blank" rel="noreferrer">Photo</a></> : null}
              </p>
            );
          })}
          {inv && sell && (
            <div style={{ marginTop: 12 }}>
              <SharePdf url={`/api/pdf/invoice/${inv.invoice_id}`} filename={inv.number} label="Send invoice PDF (WhatsApp)" />
              <p className="small muted" style={{ marginTop: 12 }}>Or send a link as a message:</p>
              <WaSend label="Send invoice link on WhatsApp" phone={o.customers?.phone}
                text={invoiceText(t, branchName, { id: inv.invoice_id, number: inv.number, total_minor: inv.total_minor, currency: inv.currency, paid_minor: inv.paid_minor, open_minor: inv.open_minor, due_on: inv.due_on, is_void: inv.is_void }, o.number)} />
            </div>
          )}
        </div>
      )}
      {inv && sell && Number(inv.open_minor) > 0 && (
        <div className="card">
          <h2>{t("money.add_payment")}</h2>
          <PaymentForm t={t} customerId={o.customer_id} backTo={`/orders/${o.id}`} currency={o.currency} preset={inv.invoice_id}
            invoices={[{ invoice_id: inv.invoice_id, number: inv.number, open_minor: inv.open_minor, currency: inv.currency }]} />
        </div>
      )}
    </Shell>
  );
}
