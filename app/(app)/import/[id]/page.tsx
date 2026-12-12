import { SubmitButton } from "@/components/SubmitButton";
import { notFound } from "next/navigation";
import { Flash, Shell } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { pname } from "@/lib/format";
import { blockingRows, type ImportRow } from "@/lib/import/loading-sheet";
import { formatMinor } from "@/lib/money";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { createReceipt, discardImport, fixRow, toggleSkip } from "../actions";

export default async function ImportPreview({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper"] });
  const { t } = c;
  const { id } = await params;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const [{ data: b }, { data: products }] = await Promise.all([
    sb.from("import_batches").select("*").eq("id", id).maybeSingle(),
    sb.from("products").select("id, name, name_so, bag_size_kg").eq("is_active", true).order("name"),
  ]);
  if (!b) notFound();
  const rows = b.rows as ImportRow[];
  const blocking = blockingRows(rows);
  const editable = b.status === "parsed";
  const wb = (rows.find((r) => !r.skip && r.waybill_ref)?.waybill_ref ?? "").trim();
  const { data: existing } = editable && wb
    ? await sb.from("receipts").select("id, number").eq("branch_id", b.branch_id).ilike("waybill_ref", wb.replace(/[\\%_]/g, "\\$&")).limit(1)
    : { data: null };
  const first = rows.find((r) => !r.skip) ?? rows[0];
  return (
    <Shell ctx={c} title={`${t("import.preview")}: ${b.file_name}`} back="/import">
      <Flash sp={sp} />
      {one(sp.dup) && <div className="notice warn">{t("import.duplicate_file")}</div>}
      {one(sp.photo) && <div className="notice warn">{one(sp.photo) === "1" ? t("import.photo_check") : t("import.photo_unsure", { lines: one(sp.photo)!.replace(/[^\d,]/g, "").replace(/,/g, ", ") })}</div>}
      {existing?.[0] && (
        <div className="notice warn">This loading sheet {wb} is already receipt <a href={`/receipts/${existing[0].id}`}><b>{existing[0].number}</b></a>. Importing it again would double the stock, so the receipt cannot be created. Discard this import.</div>
      )}
      {first && (
        <div className="card small">
          {t("receipt.truck")}: <b>{first.truck_plate}</b> · {t("receipt.driver")}: <b>{first.driver}</b> · {t("receipt.waybill")}: <b>{first.waybill_ref}</b> · {first.date_loaded}
        </div>
      )}
      <div className="card table-wrap">
        <table>
          <thead><tr><th>{t("import.row")}</th><th>{t("common.product")}</th><th>{t("common.bags")}</th><th>{t("receipt.batch")}</th><th>{t("receipt.cost_per_bag")}</th><th>{t("common.status")}</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => {
              const p = products?.find((x) => x.id === r.product_id);
              return (
                <tr key={r.line} style={r.skip ? { opacity: 0.5 } : undefined}>
                  <td>{r.line}</td>
                  <td>{p ? pname(p, c.locale) : <span>{r.product} {r.bag_size_kg}kg</span>}</td>
                  <td>{r.bags ?? r.bags_raw}</td>
                  <td>{r.batch_no}</td>
                  <td>{r.cost_minor !== null ? formatMinor(r.cost_minor, r.currency) : r.cost_raw}</td>
                  <td>
                    <span className={`badge ${r.skip ? "" : r.status === "ok" ? "ok" : "warn"}`}>
                      {r.skip ? t("import.skip") : t(`import.${r.status}` as never)}
                    </span>
                  </td>
                  <td>
                    {editable && (
                      <div className="grid">
                        {!r.skip && r.status !== "ok" && (
                          <form action={fixRow} className="row">
                            <input type="hidden" name="id" value={b.id} />
                            <input type="hidden" name="line" value={r.line} />
                            {r.status === "unknown_product" && (
                              <select name="product_id" required aria-label={t("import.pick_product")} style={{ minWidth: 180 }}>
                                <option value="">{t("import.pick_product")}</option>
                                {(products ?? []).map((x) => <option key={x.id} value={x.id}>{pname(x, c.locale)}</option>)}
                              </select>
                            )}
                            {r.status === "bad_bags" && <input name="bags" inputMode="numeric" style={{ width: 90 }} aria-label={t("common.bags")} required />}
                            {(r.status === "unknown_product" || r.status === "bad_bags") && <button className="btn small" type="submit">{t("common.save")}</button>}
                          </form>
                        )}
                        <form action={toggleSkip}>
                          <input type="hidden" name="id" value={b.id} />
                          <input type="hidden" name="line" value={r.line} />
                          <input type="hidden" name="skip" value={r.skip ? "0" : "1"} />
                          <button className="btn small secondary" type="submit">{r.skip ? t("import.unskip") : t("import.skip")}</button>
                        </form>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {editable && (
        <div className="row">
          {blocking.length > 0 && <div className="notice warn" style={{ width: "100%" }}>{t("import.blocked", { n: blocking.length })}</div>}
          <form action={createReceipt}>
            <input type="hidden" name="id" value={b.id} />
            <SubmitButton className="btn accent" disabled={blocking.length > 0 || !!existing?.[0]}>{t("import.create_receipt")}</SubmitButton>
          </form>
          <form action={discardImport}>
            <input type="hidden" name="id" value={b.id} />
            <SubmitButton className="btn secondary">{t("import.discard")}</SubmitButton>
          </form>
        </div>
      )}
    </Shell>
  );
}
