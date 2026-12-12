import { StaffNoField } from "@/components/StaffNoField";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash, Money, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { fmtDate } from "@/lib/format";
import { kg, millCtx } from "@/lib/mill";
import { supabaseServer } from "@/lib/supabase/server";
import { postBatch, saveBatchInputs } from "../../actions";

export default async function BatchPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const c = await millCtx(["owner", "storekeeper", "production_operator"], "mill");
  const { me } = c;
  const { id } = await params;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const { data: b } = await sb.from("batches").select("*, products(name, bag_size_kg), recipes(version)").eq("id", id).maybeSingle();
  if (!b) notFound();
  const draft = b.status === "draft";
  const [{ data: inputs }, { data: raw }, { data: used }, { data: materials }] = await Promise.all([
    sb.from("batch_inputs").select("id, material_id, qty_kg, materials(name)").eq("batch_id", id),
    sb.from("raw_stock").select("material_id, kg").eq("branch_id", b.branch_id),
    draft ? Promise.resolve({ data: [] }) : sb.from("stock_moves").select("qty_kg, deliveries(number, received_on, price_per_kg_minor, suppliers(name)), materials(name)")
      .eq("ref_table", "batches").eq("ref_id", id).eq("reason", "consume"),
    sb.from("materials").select("id, name").eq("is_active", true).order("name"),
  ]);
  const have = new Map((raw ?? []).map((r) => [r.material_id, Number(r.kg)]));
  const ins = ((inputs ?? []) as unknown as { id: string; material_id: string; qty_kg: number; materials: { name: string } | null }[])
    .sort((x, y) => y.qty_kg - x.qty_kg);
  const totalKg = ins.reduce((a, i) => a + i.qty_kg, 0);
  const outKg = b.bags_out * Number(b.products?.bag_size_kg ?? 0);
  const short = ins.filter((i) => (have.get(i.material_id) ?? 0) < i.qty_kg);
  const canEdit = draft && (me.role === "owner" || me.role === "production_operator");
  type U = { qty_kg: number; materials: { name: string } | null; deliveries: { number: string; received_on: string; price_per_kg_minor: number; suppliers: { name: string } | null } | null };
  return (
    <Shell ctx={c} title={`${b.number} · ${b.products?.name}`} back="/mill/production">
      <Flash sp={sp} />
      <div className="kpis">
        <div className="kpi"><small>Bags</small><b>{b.bags_out.toLocaleString("en-US")}</b></div>
        <div className="kpi"><small>Feed out</small><b>{kg(outKg)}</b></div>
        <div className="kpi"><small>Raw in</small><b>{kg(totalKg)}</b></div>
        {!draft && me.role === "owner" && b.cost_per_bag_minor != null && <div className="kpi"><small>Raw cost per bag</small><b><Money minor={b.cost_per_bag_minor} currency={me.branch.currency} /></b></div>}
      </div>
      <p className="muted">{fmtDate(b.produced_on)}{b.recipes ? ` · recipe v${b.recipes.version}` : " · no recipe"}{b.note ? ` · ${b.note}` : ""} · <span className={`badge ${draft ? "warn" : "ok"}`}>{b.status}</span>
        {!draft && <> · <Link href={`/mill/trace?lot=${encodeURIComponent(b.number)}`}>Trace this lot</Link></>}</p>
      {!draft && b.finished_lot_id && <p><Link className="btn secondary" href={`/mill/labels?batch=${id}`}>Print labels</Link></p>}
      {draft && totalKg > 0 && Math.abs(totalKg - outKg) > outKg * 0.03 && <div className="notice warn">Raw kg ({kg(totalKg)}) and feed out ({kg(outKg)}) differ by more than 3%. Check the numbers.</div>}

      {draft ? (
        <div className="card">
          <h2>Raw materials used</h2>
          <form action={saveBatchInputs}>
            <input type="hidden" name="batch_id" value={id} />
            <table>
              <thead><tr><th>Material</th><th className="right">In store</th><th>Kg used</th></tr></thead>
              <tbody>
                {ins.map((i) => (
                  <tr key={i.id}><td>{i.materials?.name}</td>
                    <td className="right">{(have.get(i.material_id) ?? 0) < i.qty_kg ? <span className="badge warn">{kg(have.get(i.material_id))}</span> : kg(have.get(i.material_id))}</td>
                    <td><input type="hidden" name="input_id" value={i.id} />
                      <input name="qty_kg" inputMode="numeric" defaultValue={i.qty_kg} disabled={!canEdit} style={{ width: 110 }} /></td></tr>
                ))}
                {canEdit && (
                  <tr><td><select name="add_material_id" defaultValue=""><option value="">Add a material…</option>{(materials ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></td>
                    <td /><td><input name="add_qty_kg" inputMode="numeric" placeholder="kg" style={{ width: 110 }} /></td></tr>
                )}
              </tbody>
            </table>
            {canEdit && <p className="muted">Set a row to 0 to take it off.</p>}
            {canEdit && <button className="btn secondary" type="submit">Save changes</button>}
          </form>
          {canEdit && (
            <form action={postBatch} style={{ marginTop: 12 }}>
              <input type="hidden" name="batch_id" value={id} />
              {short.length > 0 && <div className="notice warn">Not enough in store: {short.map((s) => s.materials?.name).join(", ")}.</div>}
              <StaffNoField label="Staff number of who ran the batch" />
              <button className="btn" type="submit" disabled={!ins.length}>Post batch: {b.bags_out} bags into store</button>
            </form>
          )}
        </div>
      ) : (
        <div className="card table-wrap">
          <h2>Raw lots used</h2>
          <table>
            <thead><tr><th>Material</th><th>Delivery</th><th>Received</th><th>Supplier</th><th className="right">Kg</th></tr></thead>
            <tbody>
              {((used ?? []) as unknown as U[]).map((u, i) => (
                <tr key={i}><td>{u.materials?.name}</td><td>{u.deliveries?.number}</td><td>{fmtDate(u.deliveries?.received_on)}</td>
                  <td>{u.deliveries?.suppliers?.name}</td><td className="right">{kg(-u.qty_kg)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Shell>
  );
}
