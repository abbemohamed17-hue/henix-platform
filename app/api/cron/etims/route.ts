/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse, type NextRequest } from "next/server";
import { buildSalesPayload, etimsConfig, parseSalesResponse, receiptQr, type EtimsConfig } from "@/lib/etims";
import { cronAllowed } from "@/lib/morning";
import { supabaseAdmin } from "@/lib/supabase/admin";

// Sends KES invoices to KRA eTIMS (OSCU saveTrnsSalesOsdc). Vercel Cron calls it once a day at 21:00 EAT
// (vercel.json "0 18 * * *"; Vercel Hobby allows daily crons only, on Pro use "*/15 * * * *") with
// "Authorization: Bearer <CRON_SECRET>". Off unless ETIMS_ENABLED=1 and the KRA values are set (lib/etims.ts):
// then nothing is queued and nothing is sent. Invoices go in their eTIMS number order; the run stops at
// the first one that fails so KRA never gets the numbers out of order. Failed ones are tried again
// on the next run, up to MAX_ATTEMPTS.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const BATCH = 25;
const MAX_ATTEMPTS = 8;

export async function GET(req: NextRequest) {
  if (!cronAllowed(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "not allowed" }, { status: 401 });
  }
  const conf = etimsConfig(process.env);
  if (!conf.on) return NextResponse.json({ ok: true, etims: conf.reason });
  const cfg = conf.cfg;
  const sb = supabaseAdmin();

  const { data: queued, error: qErr } = await sb.rpc("etims_queue", { p_branch_code: cfg.branchCode, p_since: cfg.since });
  if (qErr) return NextResponse.json({ error: `could not queue: ${qErr.message}` }, { status: 500 });

  const { data: todo, error } = await sb.from("etims_submissions").select("id, invoice_id, invc_no, attempts")
    .neq("status", "sent").lt("attempts", MAX_ATTEMPTS).order("invc_no").limit(BATCH);
  if (error) return NextResponse.json({ error: "could not read the queue" }, { status: 500 });

  let sent = 0;
  let failed: string | null = null;
  for (const s of todo ?? []) {
    const r = await sendOne(sb, cfg, s);
    if (!r.ok) { failed = r.error; break; }
    sent++;
  }
  return NextResponse.json({ ok: true, etims: "on", queued, sent, failed });
}

async function sendOne(sb: ReturnType<typeof supabaseAdmin>, cfg: EtimsConfig, s: any): Promise<{ ok: true } | { ok: false; error: string }> {
  const fail = async (error: string, payload: unknown = null, response: unknown = null) => {
    await sb.rpc("etims_record_result", { p_id: s.id, p_ok: false, p_payload: payload, p_response: response, p_error: error, p_receipt: null });
    return { ok: false as const, error };
  };
  const { data: inv } = await sb.from("invoices").select("id, number, issued_on, created_at, total_minor, terms_days, order_id, customers(name)")
    .eq("id", s.invoice_id).maybeSingle();
  if (!inv) return fail("invoice not found");
  const { data: lines } = await sb.from("order_lines")
    .select("bags, unit_price_minor, products(name, etims_item_code, etims_item_class_code, etims_tax_type)")
    .eq("order_id", inv.order_id).order("created_at");
  const built = buildSalesPayload(cfg, {
    invcNo: s.invc_no, number: inv.number, issuedOn: inv.issued_on, confirmedAt: new Date(inv.created_at),
    customerName: (inv.customers as any)?.name ?? "Customer", customerPin: null, termsDays: Number(inv.terms_days ?? 0),
    totalMinor: Number(inv.total_minor),
    lines: ((lines ?? []) as any[]).map((l) => ({
      name: l.products?.name ?? "", itemCode: l.products?.etims_item_code ?? null, classCode: l.products?.etims_item_class_code ?? null,
      taxType: l.products?.etims_tax_type ?? null, bags: Number(l.bags), unitPriceMinor: Number(l.unit_price_minor),
    })),
  });
  if (!built.ok) return fail(built.error);

  let json: unknown;
  try {
    const res = await fetch(`${cfg.baseUrl}/saveTrnsSalesOsdc`, {
      method: "POST",
      headers: { "Content-Type": "application/json", tin: cfg.tin, bhfId: cfg.bhfId, cmcKey: cfg.cmcKey },
      body: JSON.stringify(built.payload),
      signal: AbortSignal.timeout(20_000),
    });
    json = await res.json().catch(() => null);
    if (!res.ok && !json) return fail(`KRA HTTP ${res.status}`, built.payload);
  } catch (e) {
    return fail(`KRA not reachable: ${(e as Error).message}`.slice(0, 300), built.payload);
  }
  const parsed = parseSalesResponse(json);
  if (!parsed.ok) return fail(parsed.error, built.payload, json);
  const { error } = await sb.rpc("etims_record_result", {
    p_id: s.id, p_ok: true, p_payload: built.payload, p_response: json, p_error: null,
    p_receipt: { ...parsed.receipt, sdc_id: cfg.sdcId, mrc_no: cfg.mrcNo, qr_data: receiptQr(cfg, parsed.receipt.rcpt_sign) },
  });
  return error ? { ok: false, error: "sent, but the receipt could not be stored" } : { ok: true };
}
