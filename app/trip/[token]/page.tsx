import type { Metadata } from "next";
import { PhotoInput } from "@/components/PhotoInput";
import { BrandColors, LangSwitch, Logo } from "@/components/Shell";
import { publicBrand } from "@/lib/company-server";
import { HENIX_BRAND } from "@/lib/company";
import { getLocale, getT } from "@/lib/session";
import { SubmitButton } from "@/components/SubmitButton";
import { one, type SP } from "@/lib/flash";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { clientIp } from "@/lib/ip";
import { waLink } from "@/lib/phone";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { driverCloseStop } from "./actions";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  return { title: `${(await publicBrand("trip", (await params).token)).short_name} delivery trip`, robots: { index: false, follow: false } };
}

type Line = { product: string; bags: number };
type Stop = {
  id: string; seq: number; status: string; customer: string; phone: string | null; area: string | null; address: string | null;
  order: string; lines: Line[]; received_by: string | null; note: string | null; closed_at: string | null; photo: boolean;
};
type View = {
  state: "ok" | "expired" | "busy";
  trip?: { number: string; date: string; status: string; area: string | null; vehicle: string | null; driver: string | null; note: string | null; expires_at: string };
  branch?: { name: string; phone: string | null };
  stops?: Stop[]; load?: Line[];
};

/** The driver's trip page: no login, only this trip's drops, no prices. */
export default async function DriverTrip({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: SP }) {
  const { token } = await params;
  const sp = await searchParams;
  const [t, locale] = [await getT(), await getLocale()];
  const admin = supabaseAdmin();
  const { data: allowed } = await admin.rpc("rate_limit_hit", { p_key: `trip-view-ip:${await clientIp()}`, p_max: 200, p_window_seconds: 600 });
  const { data } = allowed ? await admin.rpc("public_trip", { p_token: token }) : { data: null };
  const v = data as View | null;
  const brand = allowed ? await publicBrand("trip", token) : HENIX_BRAND;
  const page = (body: React.ReactNode) => (
    <div className="shop">
      <header className="shop-top"><BrandColors brand={brand} /><div className="shop-top-row"><Logo brand={brand} />{v?.branch && <span className="shop-loc">📍 {v.branch.name}</span>}<LangSwitch locale={locale} t={t} /></div></header>
      <main style={{ maxWidth: 640 }}>{body}</main>
    </div>
  );
  if (!allowed || v?.state === "busy") return page(<div className="notice warn">{t("trip.busy")}</div>);
  if (!v || v.state !== "ok" || !v.trip) return page(<div className="notice warn">{t("trip.invalid")}</div>);

  const { trip, stops = [], load = [] } = v;
  const open = stops.filter((s) => s.status === "pending").length;
  const total = load.reduce((a, l) => a + l.bags, 0);
  return page(
    <>
      {one(sp.ok) && <div className="notice ok">{one(sp.ok)}</div>}
      {one(sp.err) && <div className="notice warn">{one(sp.err)}</div>}
      <section className="shop-hero">
        <h1>{t("trip.title", { number: trip.number })}</h1>
        <p>{fmtDate(trip.date)}{trip.area ? ` · ${trip.area}` : ""}{trip.vehicle ? ` · ${trip.vehicle}` : ""}{trip.driver ? ` · ${trip.driver}` : ""}</p>
        <p>{t("trip.progress", { open, all: stops.length, bags: total })}</p>
        {trip.note && <p className="small muted">{trip.note}</p>}
      </section>

      <details className="card">
        <summary style={{ cursor: "pointer", fontWeight: 600 }}>{t("trip.on_truck", { n: total })}</summary>
        <table style={{ marginTop: 8 }}><tbody>
          {load.map((l) => <tr key={l.product}><td>{l.product}</td><td className="right"><b>{l.bags}</b></td></tr>)}
        </tbody></table>
      </details>

      {stops.map((s) => (
        <div key={s.id} id={`s-${s.id}`} className="card" style={{ borderLeft: `4px solid ${s.status === "delivered" ? "var(--green)" : s.status === "failed" ? "#B45309" : "#d6ddd3"}` }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <div><span className="eyebrow">{t("trip.drop", { n: s.seq })}</span><br /><b>{s.customer}</b></div>
            <span className={`badge ${s.status === "delivered" ? "ok" : s.status === "failed" ? "warn" : ""}`}>
              {s.status === "delivered" ? t("trip.delivered") : s.status === "failed" ? t("trip.not_delivered") : t("trip.to_deliver")}</span>
          </div>
          {(s.area || s.address) && <p className="small">📍 {[s.area, s.address].filter(Boolean).join(", ")}</p>}
          <p>{s.lines.map((l) => <span key={l.product} style={{ display: "block" }}><b>{l.bags}</b> × {l.product}</span>)}</p>
          <p className="small muted">{t("trip.order", { number: s.order })}</p>
          {s.phone && (
            <div className="row" style={{ marginBottom: 8 }}>
              <a className="btn small secondary" href={`tel:${s.phone}`}>{t("trip.call", { phone: s.phone })}</a>
              <a className="btn small wa" target="_blank" rel="noreferrer" href={waLink(s.phone, t("trip.wa_customer", { name: s.customer, order: s.order }))}>WhatsApp</a>
            </div>
          )}
          {s.status !== "pending" ? (
            <p className="small muted">{s.received_by ? t("trip.received_by", { who: s.received_by }) : ""}{s.note ? ` · ${s.note}` : ""}{s.closed_at ? ` · ${fmtDateTime(s.closed_at)}` : ""}{s.photo ? ` · ${t("trip.photo_saved")}` : ""}</p>
          ) : (
            <form action={driverCloseStop}>
              <input type="hidden" name="token" value={token} />
              <input type="hidden" name="stop_id" value={s.id} />
              <div className="field"><label>{t("trip.received_label")}</label><input name="received_by" maxLength={80} autoComplete="off" /></div>
              <PhotoInput label={t("trip.photo_label")} accept="image/jpeg,image/png" />
              <SubmitButton name="result" value="delivered" pendingText={t("trip.saving")}>{t("trip.btn_delivered")}</SubmitButton>
              <details style={{ marginTop: 10 }}>
                <summary style={{ cursor: "pointer" }}>{t("trip.not_q")}</summary>
                <div className="field" style={{ marginTop: 8 }}><label>{t("trip.why_not")}</label><input name="reason" maxLength={300} placeholder={t("trip.why_eg")} /></div>
                <SubmitButton className="btn secondary" name="result" value="failed" pendingText={t("trip.saving")}>{t("trip.not_delivered")}</SubmitButton>
              </details>
            </form>
          )}
        </div>
      ))}

      {v.branch?.phone && <a className="btn wa block" target="_blank" rel="noreferrer" href={waLink(v.branch.phone, t("trip.wa_office", { number: trip.number }))}>{t("trip.msg_office")}</a>}
      <p className="small muted" style={{ marginTop: 12 }}>{t("trip.valid_until", { when: fmtDateTime(trip.expires_at) })}</p>
    </>,
  );
}
