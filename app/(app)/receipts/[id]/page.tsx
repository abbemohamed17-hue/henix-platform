import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { StaffNoField } from "@/components/StaffNoField";
import { notFound } from "next/navigation";
import { Flash, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { fmtDate, pname } from "@/lib/format";
import { formatMinor } from "@/lib/money";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { addLine, cancelReceipt, correctReceipt, deleteDraft, removeLine, saveLines } from "../actions";

const plain = (minor: number) => (minor / 100).toFixed(2); // display only, input goes back through toMinor

export default async function ReceiptPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper"], perm: "stock" });
  const { t, me } = c;
  const { id } = await params;
  const sb = await supabaseServer();
  const [{ data: r }, { data: lines }, { data: products }] = await Promise.all([
    sb.from("receipts").select("*").eq("id", id).maybeSingle(),
    sb.from("receipt_lines").select("*, products(name, name_so, bag_size_kg), finished_lots!receipt_lines_finished_lot_id_fkey(lot_no)").eq("receipt_id", id).order("created_at"),
    sb.from("products").select("id, name, name_so").eq("is_active", true).order("name"),
  ]);
  if (!r) notFound();
  const [{ data: correctedBy }, { data: corrects }] = await Promise.all([
    sb.from("receipts").select("id, number").eq("corrects_receipt_id", id).maybeSingle(),
    r.corrects_receipt_id ? sb.from("receipts").select("id, number").eq("id", r.corrects_receipt_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const draft = r.status === "draft" && me.role !== "accountant";
  const sum = (k: "bags_expected" | "bags_received") => (lines ?? []).reduce((a, l) => a + (l[k] ?? 0), 0);
  return (
    <Shell ctx={c} title={`${t("receipt.title")} ${r.number}`} back="/receipts">
      <Flash sp={await searchParams} />
      {correctedBy && <div className="notice info">Corrected by <Link href={`/receipts/${correctedBy.id}`}>{correctedBy.number ?? "a new draft"}</Link>.</div>}
      {corrects && <div className="notice info">This entry corrects <Link href={`/receipts/${corrects.id}`}>{corrects.number}</Link>.</div>}
      <div className="card">
        <div className="row between">
          <div className="small">
            {t("receipt.received_on")}: <b>{fmtDate(r.received_on)}</b> · {t("receipt.truck")}: <b>{r.truck_plate ?? "-"}</b> ·{" "}
            {t("receipt.driver")}: <b>{r.driver_name ?? "-"}</b> · {t("receipt.waybill")}: <b>{r.waybill_ref ?? "-"}</b>
          </div>
          <div className="row">
            <span className={`badge ${r.status === "posted" ? "ok" : "warn"}`}>{r.status === "posted" ? t("receipt.posted") : r.status === "cancelled" ? "Undone" : t("receipt.draft")}</span>
            <a className="btn small secondary" href={`/receipts/${r.id}/pdf`} target="_blank">{t("receipt.note_pdf")}</a>
            <a className="btn small secondary" href={`/receipts/${r.id}/sheet`}>Download as Excel</a>
          </div>
        </div>
        {r.status === "cancelled" && <div className="notice warn" style={{ marginTop: 10 }}>Undone {fmtDate(r.cancelled_at)}: {r.cancel_reason}. These bags are no longer in stock.</div>}
      </div>
      <form action={saveLines} className="card table-wrap">
        <input type="hidden" name="receipt_id" value={r.id} />
        <table>
          <thead><tr><th>{t("common.product")}</th><th>{t("receipt.expected")}</th><th>{t("receipt.counted")}</th><th>{t("receipt.cost_per_bag")}</th><th>{t("receipt.batch")}</th><th>{t("stock.lot")}</th></tr></thead>
          <tbody>
            {(lines ?? []).map((l) => (
              <tr key={l.id}>
                <td>{pname(l.products, c.locale)}<input type="hidden" name="line_id" value={l.id} /></td>
                <td>{l.bags_expected}</td>
                <td>{draft ? <input name={`counted_${l.id}`} defaultValue={l.bags_received ?? l.bags_expected} inputMode="numeric" style={{ width: 90 }} /> : <b>{l.bags_received}</b>}
                  {l.bags_received !== null && l.bags_received !== l.bags_expected && <div><span className="badge warn">{t("receipt.difference")}: {l.bags_received - l.bags_expected}</span></div>}
                </td>
                <td>{draft ? <input name={`cost_${l.id}`} defaultValue={plain(Number(l.cost_per_bag_minor))} inputMode="decimal" style={{ width: 100 }} /> : formatMinor(l.cost_per_bag_minor, l.currency)}</td>
                <td>{draft ? <input name={`batch_${l.id}`} defaultValue={l.batch_no ?? ""} style={{ width: 110 }} /> : l.batch_no}</td>
                <td className="small">{l.finished_lots?.lot_no}</td>
              </tr>
            ))}
            <tr><td><b>{t("common.total")}</b></td><td><b>{sum("bags_expected")}</b></td><td><b>{sum("bags_received")}</b></td><td colSpan={3} /></tr>
          </tbody>
        </table>
        {draft && (lines?.length ?? 0) > 0 && (
          <div className="row" style={{ marginTop: 12 }}>
            <StaffNoField label="Staff number of who counted (needed to post)" />
            <SubmitButton className="btn secondary" name="then" value="save">{t("common.save")}</SubmitButton>
            <SubmitButton className="btn accent" name="then" value="post">{t("receipt.post")}</SubmitButton>
          </div>
        )}
      </form>
      {draft && (
        <>
          <div className="card">
            <h3>{t("receipt.add_line")}</h3>
            <form action={addLine}>
              <input type="hidden" name="receipt_id" value={r.id} />
              <div className="form-grid">
                <div className="field"><label>{t("common.product")}</label>
                  <select name="product_id" required>{(products ?? []).map((p) => <option key={p.id} value={p.id}>{pname(p, c.locale)}</option>)}</select></div>
                <div className="field"><label>{t("common.bags")}</label><input name="bags" inputMode="numeric" required /></div>
                <div className="field"><label>{t("receipt.cost_per_bag")} ({me.branch.currency})</label><input name="cost" inputMode="decimal" /></div>
                <div className="field"><label>{t("receipt.batch")}</label><input name="batch_no" /></div>
              </div>
              <SubmitButton className="btn">{t("common.add")}</SubmitButton>
            </form>
          </div>
          {(lines ?? []).map((l) => (
            <form key={l.id} action={removeLine} style={{ display: "inline-block", marginRight: 6 }}>
              <input type="hidden" name="line_id" value={l.id} /><input type="hidden" name="receipt_id" value={r.id} />
              <button className="btn small secondary" type="submit">✕ {pname(l.products, c.locale)}</button>
            </form>
          ))}
        </>
      )}
      {r.status === "posted" && me.role !== "accountant" && (
        <div className="card">
          <h3>Undo this stock entry</h3>
          <p className="small muted">Typed by mistake (wrong product, wrong number, entered twice)? Undo takes these bags out of stock again with new rows in the stock book. It works only while none of these bags are sold. Then enter the right numbers as a new entry.</p>
          <form action={correctReceipt}>
            <input type="hidden" name="receipt_id" value={r.id} />
            <div className="field"><label>What was wrong?</label><input name="reason" required placeholder="Wrong number of bags, wrong product…" /></div>
            <div className="row">
              <SubmitButton className="btn accent">Undo and correct</SubmitButton>
              <SubmitButton className="btn secondary" formAction={cancelReceipt}>Only undo (entered twice)</SubmitButton>
            </div>
            <p className="small muted">"Undo and correct" opens a new draft with the same lines, so you only fix the wrong number and post again.</p>
          </form>
        </div>
      )}
      {draft && (
        <form action={deleteDraft} style={{ marginTop: 12 }}>
          <input type="hidden" name="receipt_id" value={r.id} />
          <SubmitButton className="btn small secondary">Throw away this draft</SubmitButton>
        </form>
      )}
    </Shell>
  );
}
