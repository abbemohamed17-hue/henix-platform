import Link from "next/link";
import { Flash, Shell } from "@/components/Shell";
import { SubmitButton } from "@/components/SubmitButton";
import { type SP } from "@/lib/flash";
import { fmtDate } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { groupByArea, loadSheet } from "@/lib/trips";
import { addToTrip, planTrip } from "../actions";

type Dsp = {
  id: string; number: string; dispatched_at: string;
  orders: { number: string; status: string; delivered_at: string | null; customers: { name: string; area: string | null; location: string | null } | null } | null;
  dispatch_lines: { bags: number; order_lines: { products: { name: string } | null } | null }[];
  delivery_stops: { status: string }[];
};
type Run = {
  id: string; number: string; run_date: string; status: string; area: string | null; vehicle_text: string | null; driver_name: string | null;
  vehicles: { plate: string } | null; delivery_stops: { status: string }[];
};

const STATUS: Record<string, [string, string]> = { planned: ["Planned", ""], on_the_way: ["On the way", "warn"], done: ["Done", "ok"] };

/** Plan delivery trips: orders that are dispatched but not delivered, grouped by area, put on a trip in driving order. */
export default async function TripsPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper", "sales_clerk"] });
  const { me, t } = c;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const since = new Date(Date.now() - 90 * 864e5).toISOString();
  const weekAgo = new Date(Date.now() - 7 * 864e5).toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" });
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" });
  const [{ data: dsp }, { data: runs }, { data: vehicles }] = await Promise.all([
    sb.from("dispatches")
      .select("id, number, dispatched_at, orders(number, status, delivered_at, customers(name, area, location)), dispatch_lines(bags, order_lines(products(name))), delivery_stops(status)")
      .eq("branch_id", me.branch.id).gte("dispatched_at", since).order("dispatched_at").limit(400),
    sb.from("delivery_runs").select("id, number, run_date, status, area, vehicle_text, driver_name, vehicles(plate), delivery_stops(status)")
      .eq("branch_id", me.branch.id).gte("run_date", weekAgo).order("run_date", { ascending: false }).order("created_at", { ascending: false }).limit(50),
    sb.from("vehicles").select("id, plate, name").eq("branch_id", me.branch.id).eq("is_active", true).order("plate"),
  ]);
  const waiting = ((dsp ?? []) as unknown as Dsp[]).filter((d) => d.orders && !d.orders.delivered_at && d.orders.status !== "cancelled"
    && !d.delivery_stops.some((s) => s.status !== "failed"));
  const groups = groupByArea(waiting, (d) => d.orders?.customers?.area);
  const trips = (runs ?? []) as unknown as Run[];
  const planned = trips.filter((r) => r.status === "planned");
  const bagsOf = (d: Dsp) => loadSheet(d.dispatch_lines.map((l) => ({ product: l.order_lines?.products?.name ?? "?", bags: l.bags })));

  return (
    <Shell ctx={c} title={t("trips.title")} back="/deliveries">
      <Flash sp={sp} />
      <div className="card">
        <h2>{t("trips.list")}</h2>
        {trips.length === 0 ? <p className="muted">{t("trips.none")}</p> : (
          <table><thead><tr><th>Trip</th><th>Date</th><th>Area</th><th>Truck · driver</th><th>Delivered</th><th>Status</th></tr></thead><tbody>
            {trips.map((r) => {
              const done = r.delivery_stops.filter((x) => x.status === "delivered").length;
              const failed = r.delivery_stops.filter((x) => x.status === "failed").length;
              return (
                <tr key={r.id}>
                  <td><Link href={`/deliveries/${r.id}`}>{r.number}</Link></td><td>{fmtDate(r.run_date)}</td><td>{r.area ?? "-"}</td>
                  <td>{r.vehicles?.plate ?? r.vehicle_text}{r.driver_name ? ` · ${r.driver_name}` : ""}</td>
                  <td>{done} / {r.delivery_stops.length}{failed ? <span className="badge warn" style={{ marginLeft: 6 }}>{failed} not delivered</span> : null}</td>
                  <td><span className={`badge ${STATUS[r.status][1]}`}>{STATUS[r.status][0]}</span></td>
                </tr>
              );
            })}
          </tbody></table>
        )}
      </div>

      <form className="card">
        <p className="eyebrow">{t("trips.waiting")}</p>
        <h2>{waiting.length} orders waiting for a truck</h2>
        {waiting.length === 0 ? <p className="muted small">Nothing waiting. Dispatch an order first (Orders → Dispatch).</p> : groups.map((g) => (
          <fieldset key={g.area} style={{ border: "1px solid var(--line)", borderRadius: 10, padding: "6px 10px", marginBottom: 10 }}>
            <legend><b>{g.area}</b> · {g.items.length} orders · {g.items.reduce((a, d) => a + bagsOf(d).total, 0)} bags</legend>
            {g.items.map((d) => {
              const b = bagsOf(d);
              return (
                <label key={d.id} className="row" style={{ gap: 8, padding: "6px 0", borderBottom: "1px solid var(--line)", alignItems: "flex-start" }}>
                  <input type="checkbox" name="dispatch_id" value={d.id} style={{ width: 22, height: 22, marginTop: 2 }} />
                  <span><b>{d.orders?.customers?.name}</b>{d.orders?.customers?.location ? `, ${d.orders.customers.location}` : ""}<br />
                    <small className="muted">{d.orders?.number} · {d.number} · {fmtDate(d.dispatched_at)}</small><br />
                    <small>{b.lines.map((l) => `${l.bags} × ${l.product}`).join(", ")}</small></span>
                </label>
              );
            })}
          </fieldset>
        ))}

        {planned.length > 0 && waiting.length > 0 && (
          <div className="row" style={{ alignItems: "flex-end", margin: "12px 0" }}>
            <div className="field" style={{ flex: 1 }}><label>{t("trips.add_to")}</label>
              <select name="trip_id">{planned.map((r) => <option key={r.id} value={r.id}>{r.number} · {fmtDate(r.run_date)}{r.area ? ` · ${r.area}` : ""}</option>)}</select></div>
            <SubmitButton className="btn secondary" formAction={addToTrip}>{t("trips.add_button")}</SubmitButton>
          </div>
        )}

        <h3 style={{ marginTop: 14 }}>{t("trips.new")}</h3>
        <div className="form-grid">
          <div className="field"><label>{t("common.date")}</label><input type="date" name="run_date" defaultValue={today} /></div>
          <div className="field"><label>Area (optional)</label><input name="area" maxLength={60} placeholder="Hodan, Wadajir…" defaultValue={groups.length === 1 && groups[0].items[0]?.orders?.customers?.area ? groups[0].area : ""} /></div>
          <div className="field"><label>Truck</label>
            <select name="vehicle_id" defaultValue="">
              <option value="">Other (write the plate below)</option>
              {(vehicles ?? []).map((v) => <option key={v.id} value={v.id}>{v.plate}{v.name ? ` · ${v.name}` : ""}</option>)}
            </select></div>
          <div className="field"><label>Other truck: number plate</label><input name="vehicle_text" maxLength={40} placeholder="Hired truck, plate" autoCapitalize="characters" /></div>
          <div className="field"><label>Driver staff no. (if staff)</label><input name="driver_no" placeholder="EMP-0007" autoCapitalize="characters" /></div>
          <div className="field"><label>Or driver name</label><input name="driver_name" maxLength={80} /></div>
          <div className="field"><label>Driver phone (for WhatsApp)</label><input name="driver_phone" inputMode="tel" maxLength={30} placeholder="+252 61 …" /></div>
          <div className="field"><label>{t("common.note")} (optional)</label><input name="note" maxLength={300} /></div>
        </div>
        <SubmitButton formAction={planTrip}>{t("trips.plan_button")}</SubmitButton>
        <p className="small muted" style={{ marginTop: 8 }}>Tick the orders for this truck, then plan the trip. You can change the driving order on the trip page.</p>
      </form>
    </Shell>
  );
}
