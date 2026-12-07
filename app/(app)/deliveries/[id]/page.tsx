import { notFound } from "next/navigation";
import { Flash, Shell } from "@/components/Shell";
import { type SP } from "@/lib/flash";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { closeStop, startRun } from "../actions";

const STATUS: Record<string, [string, string]> = { planned: ["Planned", ""], on_the_way: ["On the way", "warn"], done: ["Done", "ok"] };

type Stop = {
  id: string; seq: number; status: string; received_by: string | null; note: string | null; closed_at: string | null;
  dispatches: { number: string; orders: { number: string; customers: { name: string; phone: string | null; location: string | null } | null } | null;
    dispatch_lines: { bags: number }[] } | null;
};

/** One delivery run: start it, then sign off each drop with who received it (proof of delivery). */
export default async function RunPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator"] });
  const { id } = await params;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const { data: run } = await sb.from("delivery_runs")
    .select("id, number, run_date, status, note, started_at, finished_at, driver_staff_id, vehicles(plate, name)").eq("id", id).maybeSingle();
  if (!run) notFound();
  const [{ data: stops }, { data: driver }] = await Promise.all([
    sb.from("delivery_stops").select("id, seq, status, received_by, note, closed_at, dispatches(number, orders(number, customers(name, phone, location)), dispatch_lines(bags))")
      .eq("run_id", id).order("seq"),
    run.driver_staff_id ? sb.from("staff_names").select("staff_no, full_name").eq("id", run.driver_staff_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const v = run.vehicles as unknown as { plate: string; name: string | null } | null;
  const d = driver as { staff_no: string; full_name: string } | null;
  const list = (stops ?? []) as unknown as Stop[];
  const total = list.reduce((a, s) => a + (s.dispatches?.dispatch_lines ?? []).reduce((x, l) => x + l.bags, 0), 0);

  return (
    <Shell ctx={c} title={run.number ?? "Run"} back="/deliveries">
      <Flash sp={sp} />
      <div className="card">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2>{v?.plate}{v?.name ? ` · ${v.name}` : ""}</h2>
          <span className={`badge ${STATUS[run.status][1]}`}>{STATUS[run.status][0]}</span>
        </div>
        <p>{fmtDate(run.run_date)} · {list.length} drops · {total} bags{d ? ` · driver ${d.full_name} (${d.staff_no})` : ""}</p>
        {run.note && <p className="muted">{run.note}</p>}
        {run.started_at && <p className="small muted">Left {fmtDateTime(run.started_at)}{run.finished_at ? ` · finished ${fmtDateTime(run.finished_at)}` : ""}</p>}
        {run.status === "planned" && (
          <form action={startRun}><input type="hidden" name="run_id" value={run.id} /><button className="btn" type="submit">Start: the truck leaves now</button></form>
        )}
      </div>

      {list.map((s) => {
        const o = s.dispatches?.orders;
        const bags = (s.dispatches?.dispatch_lines ?? []).reduce((x, l) => x + l.bags, 0);
        return (
          <div key={s.id} className="card" style={{ borderLeft: `4px solid ${s.status === "delivered" ? "var(--green)" : s.status === "failed" ? "#B91C1C" : "#d6ddd3"}` }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <div><span className="eyebrow">Drop {s.seq}</span><br /><b>{o?.customers?.name}</b>{o?.customers?.location ? `, ${o.customers.location}` : ""}</div>
              <span className={`badge ${s.status === "delivered" ? "ok" : s.status === "failed" ? "warn" : ""}`}>
                {s.status === "delivered" ? "Delivered" : s.status === "failed" ? "Not delivered" : "To deliver"}</span>
            </div>
            <p className="small">{o?.number} · {s.dispatches?.number} · <b>{bags} bags</b>
              {o?.customers?.phone ? <> · <a href={`tel:${o.customers.phone}`}>{o.customers.phone}</a></> : null}</p>
            {s.status !== "pending" ? (
              <p className="small muted">{s.received_by ? `Received by ${s.received_by}` : ""}{s.note ? ` · ${s.note}` : ""}{s.closed_at ? ` · ${fmtDateTime(s.closed_at)}` : ""}</p>
            ) : run.status === "on_the_way" ? (
              <form action={closeStop} className="form-grid">
                <input type="hidden" name="run_id" value={run.id} />
                <input type="hidden" name="stop_id" value={s.id} />
                <div className="field"><label>Received by (name)</label><input name="received_by" placeholder="Name of the person who signed" /></div>
                <div className="field"><label>Note (optional; required if not delivered)</label><input name="note" placeholder="2 bags torn, customer not in…" /></div>
                <div className="row">
                  <button className="btn" type="submit" name="result" value="delivered">Delivered</button>
                  <button className="btn secondary" type="submit" name="result" value="failed">Not delivered</button>
                </div>
              </form>
            ) : null}
          </div>
        );
      })}
    </Shell>
  );
}
