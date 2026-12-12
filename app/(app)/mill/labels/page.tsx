import { PrintButton } from "@/components/PrintButton";
import { Shell } from "@/components/Shell";
import { HENIX_BRAND, type Brand } from "@/lib/company";
import { one, type SP } from "@/lib/flash";
import { appUrl, fmtDate } from "@/lib/format";
import { expandLabels, LABEL_FORMATS, labelCss, MAX_COPIES, MAX_LABELS, parseCopies, parseFormat, verifyUrl, type LabelFormat } from "@/lib/labels";
import { qrSvg } from "@/lib/qr";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

type Lbl = { lot_id: string; lot_no: string; product: string; bag_size_kg: number; token: string; produced_on: string; best_before: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ids = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []).filter((x) => UUID.test(x)).slice(0, 100);

/** Bag labels with a QR to the public verify page. For a lot, a production run or a truck load. Browser print only. */
export default async function LabelsPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper", "production_operator"], perm: "mill" });
  const sp = await searchParams;
  const format = parseFormat(one(sp.format));
  const copies = parseCopies(one(sp.copies));
  const lotIds = ids(sp.lot);
  const batch = UUID.test(one(sp.batch)) ? one(sp.batch) : "";
  const shipment = UUID.test(one(sp.shipment)) ? one(sp.shipment) : "";
  const sb = await supabaseServer();

  let source = "";
  let back = "/mill/trace";
  if (batch) {
    const { data: b } = await sb.from("batches").select("number, finished_lot_id").eq("id", batch).maybeSingle();
    if (b?.finished_lot_id) lotIds.push(b.finished_lot_id);
    source = b ? `Production run ${b.number}` : "";
    back = `/mill/production/${batch}`;
  }
  if (shipment) {
    const [{ data: s }, { data: lines }] = await Promise.all([
      sb.from("shipments").select("number").eq("id", shipment).maybeSingle(),
      sb.from("shipment_lines").select("lot_id").eq("shipment_id", shipment).order("created_at"),
    ]);
    for (const l of lines ?? []) if (!lotIds.includes(l.lot_id)) lotIds.push(l.lot_id);
    source = s ? `Truck load ${s.number}` : "";
    back = `/mill/cargo/${shipment}`;
  }

  const { data } = lotIds.length
    ? await sb.from("lot_labels").select("lot_id, lot_no, product, bag_size_kg, token, produced_on, best_before").in("lot_id", lotIds)
    : { data: [] };
  const byId = new Map(((data ?? []) as Lbl[]).map((l) => [l.lot_id, l]));
  const lots = lotIds.map((id) => byId.get(id)).filter((l): l is Lbl => !!l);
  if (!source && lots.length === 1) { source = `Lot ${lots[0].lot_no}`; back = `/mill/trace?lot=${encodeURIComponent(lots[0].lot_no)}`; }

  const base = appUrl();
  const qr = new Map(await Promise.all(lots.map(async (l) => [l.lot_id, await qrSvg(verifyUrl(base, l.token))] as const)));
  const labels = expandLabels(lots, copies);
  const wanted = lots.length * copies;

  return (
    <Shell ctx={c} title="Print labels" back={back} hideTitle>
      <style>{labelCss(format)}</style>
      <div className="no-print">
        <div className="page-head"><p className="eyebrow">{c.me.branch.name}</p><h1>Print labels{source ? ` · ${source}` : ""}</h1></div>
        <form className="card">
          {!batch && !shipment && lotIds.map((id) => <input key={id} type="hidden" name="lot" value={id} />)}
          {batch && <input type="hidden" name="batch" value={batch} />}
          {shipment && <input type="hidden" name="shipment" value={shipment} />}
          <div className="field"><label>Label size</label>
            <select name="format" defaultValue={format}>
              {(Object.keys(LABEL_FORMATS) as LabelFormat[]).map((f) => <option key={f} value={f}>{LABEL_FORMATS[f].name}</option>)}
            </select>
          </div>
          <div className="field"><label>Copies of each lot (1 to {MAX_COPIES})</label>
            <input name="copies" inputMode="numeric" defaultValue={copies} style={{ width: 110 }} />
          </div>
          <div className="row">
            <button className="btn secondary" type="submit">Show labels</button>
            {labels.length > 0 && <PrintButton label={`Print ${labels.length} label${labels.length === 1 ? "" : "s"}`} />}
          </div>
          <p className="small muted" style={{ marginTop: 8 }}>
            In the print window pick the label printer (or A4 paper for the sheet), paper size as above, margins none, scale 100%.
            The QR code opens a public page that tells a buyer the bag is genuine {c.me.company.short_name} feed.
          </p>
        </form>
        {!base && <div className="notice warn">The app address (NEXT_PUBLIC_APP_URL) is not set, so the QR codes cannot be scanned from a phone.</div>}
        {lotIds.length > 0 && lots.length === 0 && <div className="notice warn">No lot found that you may print.</div>}
        {lotIds.length === 0 && <div className="notice info">Open this page from a lot (Trace a bag), a production run or a truck load.</div>}
        {wanted > labels.length && <div className="notice warn">Only the first {MAX_LABELS} labels are shown. Print in smaller parts.</div>}
      </div>

      <div className="blabels">
        {labels.map((l, i) => <Label key={i} l={l} format={format} qr={qr.get(l.lot_id) ?? ""} brand={c.me.company} />)}
      </div>
    </Shell>
  );
}

function Label({ l, format, qr, brand }: { l: Lbl; format: LabelFormat; qr: string; brand: Brand }) {
  const net = `${Number(l.bag_size_kg)} kg`;
  if (format === "50x30") {
    return (
      <div className="blabel" style={{ flexDirection: "row", gap: "1.5mm", fontSize: "6.5pt", lineHeight: 1.15 }}>
        <div style={{ width: "26mm", height: "26mm", flex: "none" }} dangerouslySetInnerHTML={{ __html: qr }} />
        <div style={{ minWidth: 0 }}>
          <b style={{ fontSize: "7.5pt", display: "block" }}>{l.product}</b>
          <div>Lot <b>{l.lot_no}</b></div>
          <div>Made {fmtDate(l.produced_on)}</div>
          <div>Best before <b>{fmtDate(l.best_before)}</b></div>
          <div>Net {net} · HENIX</div>
        </div>
      </div>
    );
  }
  const big = format === "100x150";
  return (
    <div className="blabel" style={{ fontSize: big ? "11pt" : "8.5pt", lineHeight: 1.25, gap: big ? "2mm" : "1mm" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "0.6mm solid #1F5132", paddingBottom: "1mm" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {brand.logo_url && <img src={brand.logo_url} alt="" style={{ height: big ? "9mm" : "6mm" }} />}
        <b style={{ color: "#1F5132" }}>HENIX FEEDS</b>
      </div>
      <div style={{ fontSize: big ? "18pt" : "12pt", fontWeight: 800, lineHeight: 1.1 }}>{l.product}</div>
      <div style={{ display: "flex", gap: "3mm", flex: 1, minHeight: 0 }}>
        <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "0.5mm 2mm", alignContent: "start", flex: 1 }}>
          <span>Net weight</span><b>{net}</b>
          <span>Lot</span><b>{l.lot_no}</b>
          <span>Made</span><b>{fmtDate(l.produced_on)}</b>
          <span>Best before</span><b>{fmtDate(l.best_before)}</b>
        </div>
        {!big && <div style={{ width: "34mm", height: "34mm", flex: "none" }} dangerouslySetInnerHTML={{ __html: qr }} />}
      </div>
      {big && (
        <div style={{ textAlign: "center" }}>
          <div style={{ width: "60mm", height: "60mm", margin: "0 auto" }} dangerouslySetInnerHTML={{ __html: qr }} />
          <div style={{ fontSize: "9pt" }}>Scan to check this is genuine {brand.short_name} feed</div>
        </div>
      )}
      <div style={{ fontSize: big ? "8pt" : "6.5pt", color: "#555" }}>{brand.name === HENIX_BRAND.name ? "Henix Group · Nairobi, Kenya · +254 746 818 815" : [brand.name, brand.phone].filter(Boolean).join(" · ")}</div>
    </div>
  );
}
