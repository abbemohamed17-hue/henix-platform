import Link from "next/link";
import { Flash, Shell } from "@/components/Shell";
import { type SP } from "@/lib/flash";
import { fmtDate } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { addVehicle, planRun } from "./actions";

const STATUS: Record<string, [string, string]> = {
  planned: ["Planned", ""], on_the_way: ["On the way", "warn"], done: ["Done", "ok"],
};

/** Own delivery trucks: vehicles, runs with several drops, proof of delivery. */
export default async function DeliveriesPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator"] });
  const { me } = c;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const [{ data: vehicles }, { data: runs }, { data: dispatches }, { data: onRun }] = await Promise.all([
    sb.from("vehicles").select("id, plate, name, capacity_bags").eq("branch_id", me.branch.id).eq("is_active", true).order("plate"),
    sb.from("delivery_runs").select("id, number, run_date, status, vehicles(plate), delivery_stops(status)")
      .eq("branch_id", me.branch.id).order("run_date", { ascending: false }).order("created_at", { ascending: false }).limit(30),
    sb.from("dispatches").select("id, number, dispatched_at, orders(number, customers(name, location)), dispatch_lines(bags)")
      .eq("branch_id", me.branch.id).gte("dispatched_at", since).order("dispatched_at", { ascending: false }).limit(100),
    sb.from("delivery_stops").select("dispatch_id").eq("branch_id", me.branch.id),
  ]);
  const taken = new Set((onRun ?? []).map((x) => x.dispatch_id));
  const open = (dispatches ?? []).filter((d) => !taken.has(d.id));
  const canPlan = ["owner", "storekeeper", "sales_clerk"].includes(me.role);
  const canFleet = ["owner", "storekeeper"].includes(me.role);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" });
  const bags = (d: { dispatch_lines: { bags: number }[] }) => d.dispatch_lines.reduce((a, l) => a + l.bags, 0);
  const active = (runs ?? []).filter((r) => r.status !== "done");

  return (
    <Shell ctx={c} title="Deliveries" back="/">
      <Flash sp={sp} />
      <div className="kpi5">
        <div className="k"><span className="k-label">On the way</span><b>{(runs ?? []).filter((r) => r.status === "on_the_way").length}</b></div>
        <div className="k"><span className="k-label">Planned</span><b>{(runs ?? []).filter((r) => r.status === "planned").length}</b></div>
        <div className="k"><span className="k-label">Waiting for a truck</span><b>{open.length}</b><small>Dispatched orders, last 30 days</small></div>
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
                  <td><Link href={`/deliveries/${r.id}`}>{r.number}</Link></td><td>{fmtDate(r.run_date)}</td><td>{v?.plate}</td>
                  <td>{st.filter((x) => x.status !== "pending").length} / {st.length}</td>
                  <td><span className={`badge ${STATUS[r.status][1]}`}>{STATUS[r.status][0]}</span></td>
                </tr>
              );
            })}
          </tbody></table>
        )}
        {active.length > 0 && <p className="small muted">Drivers open the run on their phone and sign off each drop.</p>}
      </div>

      {canPlan && (
        <form action={planRun} className="card">
          <p className="eyebrow">New run</p>
          <h2>Plan a delivery run</h2>
          {(vehicles ?? []).length === 0 ? <p className="muted">Add a vehicle first.</p> : (
            <>
              <div className="form-grid">
                <div className="field"><label>Truck</label>
                  <select name="vehicle_id" required>{(vehicles ?? []).map((v) => <option key={v.id} value={v.id}>{v.plate}{v.name ? ` · ${v.name}` : ""}{v.capacity_bags ? ` (${v.capacity_bags} bags)` : ""}</option>)}</select></div>
                <div className="field"><label>Driver staff no. (optional)</label><input name="driver_no" placeholder="EMP-0007" autoCapitalize="characters" /></div>
                <div className="field"><label>Date</label><input type="date" name="run_date" defaultValue={today} /></div>
                <div className="field"><label>Note (optional)</label><input name="note" maxLength={300} placeholder="Route: Nairobi, Kiserian, Kajiado" /></div>
              </div>
              <p className="small"><b>Orders to drop</b> (dispatched, not on a truck yet)</p>
              {open.length === 0 ? <p className="muted small">Nothing waiting. Dispatch an order first (Orders → Dispatch).</p> : open.map((d) => {
                const o = d.orders as unknown as { number: string; customers: { name: string; location: string | null } | null } | null;
                return (
                  <label key={d.id} className="row" style={{ gap: 8, padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
                    <input type="checkbox" name="dispatch_id" value={d.id} />
                    <span><b>{o?.customers?.name}</b>{o?.customers?.location ? `, ${o.customers.location}` : ""}<br />
                      <small className="muted">{o?.number} · {d.number} · {bags(d)} bags · {fmtDate(d.dispatched_at)}</small></span>
                  </label>
                );
              })}
              <button className="btn" type="submit" style={{ marginTop: 10 }} disabled={open.length === 0}>Plan the run</button>
            </>
          )}
        </form>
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
