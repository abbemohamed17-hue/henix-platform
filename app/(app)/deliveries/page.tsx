import Link from "next/link";
import { Flash, Shell } from "@/components/Shell";
import { type SP } from "@/lib/flash";
import { fmtDate } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { addVehicle } from "./actions";

const STATUS: Record<string, ["deliveries.planned" | "deliveries.on_the_way" | "deliveries.done", string]> = {
  planned: ["deliveries.planned", ""], on_the_way: ["deliveries.on_the_way", "warn"], done: ["deliveries.done", "ok"],
};

/** Own delivery trucks: vehicles, runs with several drops, proof of delivery. */
export default async function DeliveriesPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator"] });
  const { me, t } = c;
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
    <Shell ctx={c} title={t("menu.deliveries")} back="/">
      <Flash sp={sp} />
      <div className="kpi5">
        <div className="k"><span className="k-label">{t("deliveries.on_the_way")}</span><b>{(runs ?? []).filter((r) => r.status === "on_the_way").length}</b></div>
        <div className="k"><span className="k-label">{t("deliveries.planned")}</span><b>{(runs ?? []).filter((r) => r.status === "planned").length}</b></div>
        <div className="k"><span className="k-label">{t("deliveries.waiting_truck")}</span><b>{open.length}</b><small>{t("trips.waiting")}</small></div>
        <div className="k"><span className="k-label">{t("deliveries.vehicles")}</span><b>{(vehicles ?? []).length}</b></div>
      </div>

      <div className="card">
        <h2>{t("deliveries.runs")}</h2>
        {(runs ?? []).length === 0 ? <p className="muted">{t("deliveries.no_runs")}</p> : (
          <table><thead><tr><th>{t("deliveries.run")}</th><th>{t("common.date")}</th><th>{t("deliveries.truck")}</th><th>{t("deliveries.drops")}</th><th>{t("common.status")}</th></tr></thead><tbody>
            {(runs ?? []).map((r) => {
              const st = r.delivery_stops ?? [];
              const v = r.vehicles as unknown as { plate: string } | null;
              return (
                <tr key={r.id}>
                  <td><Link href={`/deliveries/${r.id}`}>{r.number}</Link></td><td>{fmtDate(r.run_date)}</td><td>{v?.plate ?? r.vehicle_text}{r.area ? ` · ${r.area}` : ""}</td>
                  <td>{st.filter((x) => x.status !== "pending").length} / {st.length}</td>
                  <td><span className={`badge ${STATUS[r.status][1]}`}>{t(STATUS[r.status][0])}</span></td>
                </tr>
              );
            })}
          </tbody></table>
        )}
        {active.length > 0 && <p className="small muted">{t("deliveries.driver_help")}</p>}
      </div>

      {canPlan && (
        <div className="card">
          <p className="eyebrow">{t("deliveries.plan")}</p>
          <h2>{t("trips.title")}</h2>
          <p className="muted small">{t("deliveries.plan_help")}</p>
          <Link className="btn" href="/deliveries/trips">{t("deliveries.plan_trips", { n: open.length })}</Link>
        </div>
      )}

      <div className="card">
        <h2>{t("deliveries.vehicles")}</h2>
        {(vehicles ?? []).map((v) => <p key={v.id}><b>{v.plate}</b>{v.name ? ` · ${v.name}` : ""}{v.capacity_bags ? ` · ${t("deliveries.cap_bags", { n: v.capacity_bags })}` : ""}</p>)}
        {canFleet && (
          <form action={addVehicle} className="form-grid" style={{ marginTop: 8 }}>
            <div className="field"><label>{t("deliveries.plate")}</label><input name="plate" required placeholder="KDA 123X" autoCapitalize="characters" /></div>
            <div className="field"><label>{t("deliveries.vname")}</label><input name="name" placeholder="Isuzu FRR" /></div>
            <div className="field"><label>{t("deliveries.holds")}</label><input name="capacity_bags" inputMode="numeric" placeholder="200" /></div>
            <div className="field"><label>&nbsp;</label><button className="btn secondary" type="submit">{t("deliveries.add_vehicle")}</button></div>
          </form>
        )}
      </div>
    </Shell>
  );
}
