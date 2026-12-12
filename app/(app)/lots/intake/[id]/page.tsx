import Link from "next/link";
import { notFound } from "next/navigation";
import { HoldBox, LabForm, LabTable, type HoldRow, type LabRow } from "@/components/Lab";
import { Flash, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { fmtDate } from "@/lib/format";
import { kg, millCtx } from "@/lib/mill";
import { supabaseServer } from "@/lib/supabase/server";

// Lab results of one raw material delivery. Outside the material's limits = on hold in the raw store.
export default async function IntakeLabPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const c = await millCtx(["owner", "storekeeper", "gate_clerk", "production_operator"], "mill");
  const { me } = c;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const sb = await supabaseServer();
  const { data: d } = await sb.from("deliveries")
    .select("id, number, received_on, net_kg, moisture_pct, aflatoxin_ppb, status, suppliers(name), materials(name, qc_max_moisture_pct, qc_max_aflatoxin_ppb, qc_min_protein_pct)")
    .eq("id", id).maybeSingle();
  if (!d) notFound();
  const [{ data: results }, { data: holds }] = await Promise.all([
    sb.from("lab_results").select("*").eq("delivery_id", id).order("tested_on", { ascending: false }).order("created_at", { ascending: false }),
    sb.from("qc_holds").select("id, status, reason, decision_note, created_at, decided_at").eq("delivery_id", id).order("created_at", { ascending: false }),
  ]);
  const dd = d as unknown as { number: string; received_on: string; net_kg: number; moisture_pct: number | null; aflatoxin_ppb: number | null; status: string;
    suppliers: { name: string } | null; materials: { name: string; qc_max_moisture_pct: number | null; qc_max_aflatoxin_ppb: number | null; qc_min_protein_pct: number | null } | null };
  const back = `/lots/intake/${id}`;
  return (
    <Shell ctx={c} title={`Delivery ${dd.number ?? ""}`} back="/mill/intake">
      <Flash sp={await searchParams} />
      <div className="card">
        <h2 style={{ margin: 0 }}>{dd.materials?.name}</h2>
        <p className="muted">{dd.suppliers?.name} · {fmtDate(dd.received_on)} · {kg(dd.net_kg)} · {dd.status}
          {dd.moisture_pct != null ? ` · gate moisture ${dd.moisture_pct}%` : ""}{dd.aflatoxin_ppb != null ? ` · gate aflatoxin ${dd.aflatoxin_ppb} ppb` : ""}</p>
        <p className="small muted">Limits: moisture max {dd.materials?.qc_max_moisture_pct ?? "–"}% · aflatoxin max {dd.materials?.qc_max_aflatoxin_ppb ?? "–"} ppb · protein min {dd.materials?.qc_min_protein_pct ?? "–"}%
          {me.role === "owner" && <> · <Link href="/quality?tab=limits">change</Link></>}</p>
      </div>
      <h2>Hold</h2>
      <HoldBox holds={(holds ?? []) as HoldRow[]} canDecide={["owner", "storekeeper"].includes(me.role)} deliveryId={id} backTo={back} />
      <h2>Lab results</h2>
      <div className="card"><LabTable rows={(results ?? []) as LabRow[]} /></div>
      <LabForm deliveryId={id} backTo={back} />
    </Shell>
  );
}
