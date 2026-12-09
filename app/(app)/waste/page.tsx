import { Flash, Money, Shell } from "@/components/Shell";
import { SubmitButton } from "@/components/SubmitButton";
import { RequestKey } from "@/components/RequestKey";
import type { SP } from "@/lib/flash";
import { fmtDateTime } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { recordWaste } from "../service/actions";

const CAUSES: [string, string][] = [
  ["spill", "Fell on the floor / spilled"], ["torn_bag", "Torn bag"], ["wet_mould", "Wet or mouldy"], ["pests", "Rats or insects"],
  ["expired", "Too old"], ["production", "Production waste"], ["transport", "Damaged in transport"], ["other", "Other"],
];
const GRADES: [string, string][] = [
  ["scrap", "Scrap: thrown away"], ["grade_b", "Grade B: sell cheaper"], ["rework", "Rework: back into production"], ["animal_reuse", "Reuse as animal feed"],
];

/** Waste and loss: take lost bags or kg out of stock, with cause, quality class and who did it. */
export default async function WastePage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper", "production_operator"], perm: "stock" });
  const { me } = c;
  const sb = await supabaseServer();
  const mill = me.branch.kind === "mill";
  const month = new Date().toISOString().slice(0, 7) + "-01";
  const [{ data: products }, { data: raw }, { data: rows }] = await Promise.all([
    sb.from("stock_by_product").select("product_id, name, bags").eq("branch_id", me.branch.id).gt("bags", 0).order("name"),
    mill ? sb.from("raw_stock").select("material_id, name, kg").eq("branch_id", me.branch.id).gt("kg", 0).order("name") : Promise.resolve({ data: [] }),
    sb.from("waste_records").select("id, number, item_type, qty_bags, qty_kg, cause, grade, note, loss_minor, currency, recorded_at, products(name), materials(name), staff(staff_no, full_name)")
      .eq("branch_id", me.branch.id).order("recorded_at", { ascending: false }).limit(50),
  ]);
  const thisMonth = (rows ?? []).filter((r) => r.recorded_at >= month);
  const lost = thisMonth.reduce((a, r) => a + Number(r.loss_minor), 0);
  const canWrite = me.role !== "accountant";
  return (
    <Shell ctx={c} title="Waste and loss" back="/">
      <Flash sp={await searchParams} />
      <div className="stats">
        <div className="stat"><small>Lost this month</small><b><Money minor={lost} currency={me.branch.currency} /></b><span>at cost price</span></div>
        <div className="stat"><small>Records this month</small><b>{thisMonth.length}</b></div>
      </div>
      {canWrite && (
        <form action={recordWaste} className="card">
          <RequestKey />
          <p className="eyebrow">Record a loss</p>
          <h2>What was lost?</h2>
          <div className="form-grid">
            <div className="field"><label>Product or material</label>
              <select name="item" required defaultValue="">
                <option value="" disabled>— choose —</option>
                <optgroup label="Bags of feed">{(products ?? []).map((p) => <option key={p.product_id} value={`finished|${p.product_id}`}>{p.name} ({p.bags} bags)</option>)}</optgroup>
                {mill && <optgroup label="Raw material (kg)">{(raw ?? []).map((m) => <option key={m.material_id} value={`raw|${m.material_id}`}>{m.name} ({Number(m.kg).toLocaleString("en-US")} kg)</option>)}</optgroup>}
              </select></div>
            <div className="field"><label>How many (bags, or kg for raw material)</label><input name="qty" inputMode="numeric" required maxLength={7} /></div>
            <div className="field"><label>Cause</label><select name="cause">{CAUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
            <div className="field"><label>Quality class</label><select name="grade">{GRADES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
            <div className="field"><label>Your staff number</label><input name="staff_no" required autoCapitalize="characters" placeholder="e.g. EMP-0007" maxLength={20} /></div>
          </div>
          <div className="field"><label>What happened (comment)</label><input name="note" maxLength={300} placeholder="e.g. Pallet fell from the forklift in aisle 3" /></div>
          <SubmitButton className="btn accent">Record loss and take out of stock</SubmitButton>
        </form>
      )}
      <div className="card">
        <h2>Losses</h2>
        {!rows?.length && <p className="muted">No losses recorded.</p>}
        <div className="table-wrap"><table>
          <thead><tr><th>No.</th><th>What</th><th className="right">Qty</th><th>Cause</th><th>Class</th><th>By</th><th className="right">Value</th></tr></thead>
          <tbody>
            {(rows ?? []).map((r) => {
              const p = r.products as unknown as { name: string } | null, m = r.materials as unknown as { name: string } | null;
              const st = r.staff as unknown as { staff_no: string; full_name: string } | null;
              return (
                <tr key={r.id}>
                  <td>{r.number}<div className="small muted">{fmtDateTime(r.recorded_at)}</div></td>
                  <td className="wrap">{p?.name ?? m?.name}{r.note && <div className="small muted">{r.note}</div>}</td>
                  <td className="right">{r.qty_bags ? `${r.qty_bags} bags` : `${Number(r.qty_kg).toLocaleString("en-US")} kg`}</td>
                  <td>{CAUSES.find(([v]) => v === r.cause)?.[1]}</td>
                  <td>{GRADES.find(([v]) => v === r.grade)?.[1].split(":")[0]}</td>
                  <td>{st?.staff_no}</td>
                  <td className="right"><Money minor={r.loss_minor} currency={r.currency} /></td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
      </div>
    </Shell>
  );
}
