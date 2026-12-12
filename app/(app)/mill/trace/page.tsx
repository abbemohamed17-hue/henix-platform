import Link from "next/link";
import { Shell } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { kg } from "@/lib/mill";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

type Trace = {
  lot: { lot_no: string; branch: string; product: string; received_on: string; bags: number };
  batch: { number: string; produced_on: string; bags: number; recipe_version: number | null } | null;
  inputs: { material: string; kg: number; delivery: string; received_on: string; supplier: string; location: string | null; moisture: number | null; grade: string | null }[];
};

export default async function TracePage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper", "production_operator"], perm: "mill" });
  const sp = await searchParams;
  const lot = one(sp.lot).trim();
  let t: Trace | null = null;
  let err = "";
  if (lot) {
    const sb = await supabaseServer();
    const { data, error } = await sb.rpc("trace_lot", { p_lot_no: lot });
    if (error) err = "You may not see this lot.";
    else if (!data) err = "No lot with that number.";
    else t = data as Trace;
  }
  // the lot's QR code: labels for everyone here, scan count for the owner
  const code = t ? (await (await supabaseServer()).from("lot_labels").select("lot_id, scan_count, last_scanned_at")
    .eq("lot_no", t.lot.lot_no).maybeSingle()).data as { lot_id: string; scan_count: number; last_scanned_at: string | null } | null : null;
  const step = (n: number, title: string, body: React.ReactNode) => (
    <div className="card"><small className="muted">Step {n}</small><h3 style={{ margin: "2px 0" }}>{title}</h3><div>{body}</div></div>
  );
  return (
    <Shell ctx={c} title="Trace a bag" back="/">
      <p className="muted">Type the lot or batch number printed on the bag (for example BAT-NGO-2026-0003, or the Mogadishu lot number). You see where it was made and which farmers delivered what went into it.</p>
      <form className="row" style={{ marginBottom: 12 }}>
        <input name="lot" defaultValue={lot} placeholder="Lot or batch number" style={{ flex: 1 }} />
        <button className="btn" type="submit">Trace</button>
      </form>
      {err && <div className="notice warn">{err}</div>}
      {t && (
        <>
          {step(1, "The lot", <>{t.lot.product} · lot <b>{t.lot.lot_no}</b> in {t.lot.branch} · {t.lot.bags} bags · {fmtDate(t.lot.received_on)}
            {code && <div className="row" style={{ marginTop: 8, alignItems: "center" }}>
              <Link className="btn secondary" href={`/mill/labels?lot=${code.lot_id}`}>Print labels</Link>
              {c.me.role === "owner" && <span className="small muted">QR checked {code.scan_count} time{code.scan_count === 1 ? "" : "s"}
                {code.last_scanned_at ? ` · last ${fmtDateTime(code.last_scanned_at)}` : ""}</span>}
            </div>}</>)}
          {t.batch ? step(2, "The production batch", <>Batch <b>{t.batch.number}</b> made at Nairobi on {fmtDate(t.batch.produced_on)} · {t.batch.bags} bags{t.batch.recipe_version ? ` · recipe v${t.batch.recipe_version}` : ""}</>)
            : step(2, "The production batch", <span className="muted">This lot came in before Nairobi recorded production in the system.</span>)}
          {t.inputs.length > 0 && (
            <div className="card table-wrap">
              <small className="muted">Step 3</small><h3 style={{ margin: "2px 0" }}>Raw materials and who delivered them</h3>
              <table>
                <thead><tr><th>Material</th><th className="right">Used</th><th>Delivery</th><th>Received</th><th>Supplier</th><th>Moisture</th></tr></thead>
                <tbody>{t.inputs.map((i, n) => <tr key={n}><td>{i.material}</td><td className="right">{kg(i.kg)}</td><td>{i.delivery}</td><td>{fmtDate(i.received_on)}</td>
                  <td>{i.supplier}{i.location ? `, ${i.location}` : ""}</td><td>{i.moisture != null ? `${i.moisture}%` : ""}{i.grade ? ` · ${i.grade}` : ""}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </>
      )}
      {!lot && <p><Link href="/mill/stock">See the lots in store</Link></p>}
    </Shell>
  );
}
