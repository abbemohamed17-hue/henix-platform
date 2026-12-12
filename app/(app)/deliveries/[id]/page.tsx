import { notFound } from "next/navigation";
import { CopyBox } from "@/components/CopyBox";
import { PrintButton } from "@/components/PrintButton";
import { Flash, Shell } from "@/components/Shell";
import { WaSend } from "@/components/WaSend";
import { type SP } from "@/lib/flash";
import { appUrl, fmtDate, fmtDateTime } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { driverMessage, loadSheet } from "@/lib/trips";
import { closeStop, makeTripLink, moveStop, removeStop, startRun, stopTripLinks } from "../actions";

const STATUS: Record<string, [string, string]> = { planned: ["Planned", ""], on_the_way: ["On the way", "warn"], done: ["Done", "ok"] };

type Stop = {
  id: string; seq: number; status: string; received_by: string | null; note: string | null; closed_at: string | null;
  photo_path: string | null; closed_via: string | null;
  dispatches: { number: string; orders: { id: string; number: string; customers: { name: string; phone: string | null; location: string | null; area: string | null } | null } | null;
    dispatch_lines: { bags: number; order_lines: { products: { name: string } | null } | null }[] } | null;
};

/** One delivery trip: driving order, truck load sheet, driver link, and proof of delivery per drop. */
export default async function RunPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator"] });
  const { me, t } = c;
  const { id } = await params;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const { data: run } = await sb.from("delivery_runs")
    .select("id, number, run_date, status, note, area, vehicle_text, driver_name, driver_phone, started_at, finished_at, driver_staff_id, vehicles(plate, name)")
    .eq("id", id).maybeSingle();
  if (!run) notFound();
  const fleet = ["owner", "storekeeper", "sales_clerk"].includes(me.role);
  const [{ data: stops }, { data: driver }, { data: links }] = await Promise.all([
    sb.from("delivery_stops").select("id, seq, status, received_by, note, closed_at, photo_path, closed_via, dispatches(number, orders(id, number, customers(name, phone, location, area)), dispatch_lines(bags, order_lines(products(name))))")
      .eq("run_id", id).order("seq"),
    run.driver_staff_id ? sb.from("staff_names").select("staff_no, full_name").eq("id", run.driver_staff_id).maybeSingle() : Promise.resolve({ data: null }),
    fleet ? sb.from("delivery_trip_links").select("token, expires_at").eq("run_id", id).is("revoked_at", null)
      .gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(1) : Promise.resolve({ data: [] }),
  ]);
  const v = run.vehicles as unknown as { plate: string; name: string | null } | null;
  const d = driver as { staff_no: string; full_name: string } | null;
  const list = (stops ?? []) as unknown as Stop[];
  const lineOf = (s: Stop) => (s.dispatches?.dispatch_lines ?? []).map((l) => ({ product: l.order_lines?.products?.name ?? "?", bags: l.bags }));
  const load = loadSheet(list.filter((s) => s.status !== "failed").flatMap(lineOf));
  const delivered = list.filter((s) => s.status === "delivered").length;
  const failed = list.filter((s) => s.status === "failed").length;
  const link = (links ?? [])[0] as { token: string; expires_at: string } | undefined;
  const url = link ? `${appUrl()}/trip/${link.token}` : "";
  const truck = v?.plate ?? run.vehicle_text ?? "";

  return (
    <Shell ctx={c} title={run.number ?? "Trip"} back="/deliveries/trips">
      <Flash sp={sp} />
      <div className="card">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2>{truck}{v?.name ? ` · ${v.name}` : ""}</h2>
          <span className={`badge ${STATUS[run.status][1]}`}>{STATUS[run.status][0]}</span>
        </div>
        <p>{fmtDate(run.run_date)}{run.area ? ` · ${run.area}` : ""} · {list.length} drops · {load.total} bags
          {d ? ` · driver ${d.full_name} (${d.staff_no})` : run.driver_name ? ` · driver ${run.driver_name}` : ""}
          {run.driver_phone ? <> · <a href={`tel:${run.driver_phone}`}>{run.driver_phone}</a></> : null}</p>
        <p><b>{delivered}</b> delivered · <b>{failed}</b> not delivered · <b>{list.length - delivered - failed}</b> to go</p>
        {run.note && <p className="muted">{run.note}</p>}
        {run.started_at && <p className="small muted">Left {fmtDateTime(run.started_at)}{run.finished_at ? ` · finished ${fmtDateTime(run.finished_at)}` : ""}</p>}
        {run.status === "planned" && fleet && (
          <form action={startRun} className="no-print"><input type="hidden" name="run_id" value={run.id} /><button className="btn" type="submit">Start: the truck leaves now</button></form>
        )}
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2>{t("trips.load_sheet")}</h2>
          <span className="no-print"><PrintButton /></span>
        </div>
        {load.lines.length === 0 ? <p className="muted">No drops on this trip.</p> : (
          <table><thead><tr><th>Product</th><th className="right">Bags</th></tr></thead><tbody>
            {load.lines.map((l) => <tr key={l.product}><td>{l.product}</td><td className="right">{l.bags}</td></tr>)}
            <tr><td><b>{t("common.total")}</b></td><td className="right"><b>{load.total}</b></td></tr>
          </tbody></table>
        )}
      </div>

      {fleet && run.status !== "done" && (
        <div className="card no-print" id="driver">
          <h2>{t("trips.driver_link")}</h2>
          <p className="small muted">The driver opens this on his phone, without a login. It shows only this trip: customers, phones, areas and bags. No prices. It works for 3 days.</p>
          {link ? (
            <>
              <CopyBox text={url} />
              <p className="small muted">Works until {fmtDateTime(link.expires_at)}.</p>
              <WaSend label="Send to the driver on WhatsApp" phone={run.driver_phone}
                text={driverMessage({ branch: me.branch.name, number: run.number ?? "", date: fmtDate(run.run_date), stops: list.length, bags: load.total, url, driver: run.driver_name })} />
              <form action={stopTripLinks} style={{ marginTop: 10 }}><input type="hidden" name="run_id" value={run.id} />
                <button className="btn small secondary" type="submit">Stop this link (lost phone, other driver)</button></form>
            </>
          ) : (
            <form action={makeTripLink}><input type="hidden" name="run_id" value={run.id} /><button className="btn" type="submit">Make the driver link</button></form>
          )}
        </div>
      )}

      {list.map((s, i) => {
        const o = s.dispatches?.orders;
        const ls = loadSheet(lineOf(s));
        return (
          <div key={s.id} className="card" style={{ borderLeft: `4px solid ${s.status === "delivered" ? "var(--green)" : s.status === "failed" ? "#B45309" : "#d6ddd3"}` }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <div><span className="eyebrow">Drop {s.seq}</span><br /><b>{o?.customers?.name}</b>
                {o?.customers?.area ? ` · ${o.customers.area}` : ""}{o?.customers?.location ? `, ${o.customers.location}` : ""}</div>
              <span className={`badge ${s.status === "delivered" ? "ok" : s.status === "failed" ? "warn" : ""}`}>
                {s.status === "delivered" ? "Delivered" : s.status === "failed" ? "Not delivered" : "To deliver"}</span>
            </div>
            <p className="small"><a href={`/orders/${o?.id}`}>{o?.number}</a> · {s.dispatches?.number} · <b>{ls.lines.map((l) => `${l.bags} × ${l.product}`).join(", ")}</b>
              {o?.customers?.phone ? <> · <a href={`tel:${o.customers.phone}`}>{o.customers.phone}</a></> : null}</p>
            {s.status !== "pending" ? (
              <p className="small muted">{s.received_by ? `Received by ${s.received_by}` : ""}{s.note ? ` · ${s.note}` : ""}
                {s.closed_at ? ` · ${fmtDateTime(s.closed_at)}` : ""}{s.closed_via === "link" ? " · by the driver link" : ""}
                {s.photo_path ? <> · <a href={`/deliveries/photo/${s.id}`} target="_blank" rel="noreferrer">Photo</a></> : null}</p>
            ) : run.status === "planned" && fleet ? (
              <div className="row no-print">
                {i > 0 && <form action={moveStop}><input type="hidden" name="run_id" value={run.id} /><input type="hidden" name="stop_id" value={s.id} />
                  <input type="hidden" name="dir" value="up" /><button className="btn small secondary" type="submit" aria-label="Move up">↑ Earlier</button></form>}
                {i < list.length - 1 && <form action={moveStop}><input type="hidden" name="run_id" value={run.id} /><input type="hidden" name="stop_id" value={s.id} />
                  <input type="hidden" name="dir" value="down" /><button className="btn small secondary" type="submit" aria-label="Move down">↓ Later</button></form>}
                <form action={removeStop}><input type="hidden" name="run_id" value={run.id} /><input type="hidden" name="stop_id" value={s.id} />
                  <button className="btn small secondary" type="submit">Take off the trip</button></form>
              </div>
            ) : run.status === "on_the_way" && fleet ? (
              <form action={closeStop} className="form-grid no-print">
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
