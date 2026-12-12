import Link from "next/link";
import { Flash, Shell } from "@/components/Shell";
import { type SP } from "@/lib/flash";
import { fmtDate } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { addVehicle } from "./actions";

const STATUS: Record<string, [string, string]> = {
  planned: ["Planned", ""], on_the_way: ["On the way", "warn"], done: ["Done", "ok"],
};

/** Own delivery trucks: vehicles, runs with several drops, proof of delivery. */
export default async function DeliveriesPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator"] });
  const { me } = c;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const since = new Date(Date.now() - 90 * 864e5).toISOString();
  const [{ data: vehicles }, { data: runs }, { data: dispatches }, { data: onRun }] = await Promise.all([
    sb.from("vehicles").select("id, plate, name, capacity_bags").eq("branch_id", me.branch.id).eq("is_active", true).order("plate"),
    sb.from("delivery_runs").select("id, number, run_date, status, area, vehicle_text, vehicles(plate), delivery_stops(status)")
      .eq("branch_id", me.branch.id).order("run_date", { ascending: false }).order("created_at", { ascending: false }).limit(30),
    sb.from("dispatches").select("id, orders(status, delivered_at)")
      .eq("branch_id", me.branch.id).gte("dispatched_at", since).order("dispatched_at", { ascending: false }).limit(400),
    sb.from("delivery_stops").select("dispatch_id").eq("branch_id", me.branch.id).neq("status", "failed"),
  ]);
  const taken = new Set((onRun ?? []).map((x) => x.dispatch_id));
  const open = (dispatches ?? []).filter((d) => {
    const o = d.orders as unknown as { status: string; delivered_at: string | null } | null;
    return !taken.has(d.id) && o && !o.delivered_at && o.status !== "cancelled";
  });
  const canPlan = ["owner", "storekeeper", "sales_clerk"].includes(me.role);
  const canFleet = ["owner", "storekeeper"].includes(me.role);
  const active = (runs ?? []).filter((r) => r.status !== "done");

  return (
    <Shell ctx={c} title="Deliveries" back="/">
      <Flash sp={sp} />
      <div className="kpi5">
        <div className="k"><span className="k-label">On the way</span><b>{(runs ?? []).filter((r) => r.status === "on_the_way").length}</b></div>
        <div className="k"><span className="k-label">Planned</span><b>{(runs ?? []).filter((r) => r.status === "planned").length}</b></div>
        <div className="k"><span className="k-label">Waiting for a truck</span><b>{open.length}</b><small>Dispatched, not delivered</small></div>
        <div className="k"><span className="k-label">Vehicles</span><b>{(vehicles ?? []).length}</b></div>
      </div>

      <div className="card">
        <h2>Runs</h2>
        {(runs ?? []).length === 0 ? <p className="muted">No runs yet. Plan one below: pick a truck and the orders it drops.</p> : (
          <table><thead><tr><th>Run</th><th>Date</th><th>Truck</th><th>Drops</th><th>Status</th></tr></thead><tbody>
            {(runs ?? []).map((r) => {
              const st = r.delivery_stops ?? [];
              const v = r.vehicles as unknown as { plate: string } | null;
              return (
                <tr key={r.id}>
                  <td><Link href={`/deliveries/${r.id}`}>{r.number}</Link></td><td>{fmtDate(r.run_date)}</td><td>{v?.plate ?? r.vehicle_text}{r.area ? ` · ${r.area}` : ""}</td>
                  <td>{st.filter((x) => x.status !== "pending").length} / {st.length}</td>
                  <td><span className={`badge ${STATUS[r.status][1]}`}>{STATUS[r.status][0]}</span></td>
                </tr>
              );
            })}
          </tbody></table>
        )}
        {active.length > 0 && <p className="small muted">Drivers open the trip link on their phone and sign off each drop.</p>}
      </div>

      {canPlan && (
        <div className="card">
          <p className="eyebrow">Plan</p>
          <h2>Delivery trips</h2>
          <p className="muted small">Group the waiting orders by area, put them on a truck in driving order, and send the driver his link.</p>
          <Link className="btn" href="/deliveries/trips">Plan trips ({open.length} waiting)</Link>
        </div>
      )}

      <div className="card">
        <h2>Vehicles</h2>
        {(vehicles ?? []).map((v) => <p key={v.id}><b>{v.plate}</b>{v.name ? ` · ${v.name}` : ""}{v.capacity_bags ? ` · ${v.capacity_bags} bags` : ""}</p>)}
        {canFleet && (
          <form action={addVehicle} className="form-grid" style={{ marginTop: 8 }}>
            <div className="field"><label>Number plate</label><input name="plate" required placeholder="KDA 123X" autoCapitalize="characters" /></div>
            <div className="field"><label>Name (optional)</label><input name="name" placeholder="Isuzu FRR" /></div>
            <div className="field"><label>Holds bags (optional)</label><input name="capacity_bags" inputMode="numeric" placeholder="200" /></div>
            <div className="field"><label>&nbsp;</label><button className="btn secondary" type="submit">Add vehicle</button></div>
          </form>
        )}
      </div>
    </Shell>
  );
}
