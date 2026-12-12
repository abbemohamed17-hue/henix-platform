import { fmtDate } from "@/lib/format";
import { clientIp } from "@/lib/ip";
import { certificateSpec, type Certificate } from "@/lib/lab";
import { pdfResponse, renderDoc } from "@/lib/pdf/doc";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { publicBrand } from "@/lib/company-server";

export const dynamic = "force-dynamic";

// Certificate of analysis for a customer, from their private page: only a lot they received.
export async function GET(_req: Request, { params }: { params: Promise<{ token: string; lot: string }> }) {
  const { token, lot } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(lot) || token.length < 40) return new Response("Not found", { status: 404 });
  const admin = supabaseAdmin();
  const { data: ok } = await admin.rpc("rate_limit_hit", { p_key: `cust-cert:${await clientIp()}`, p_max: 30, p_window_seconds: 600 });
  if (!ok) return new Response("Too many requests. Please wait a few minutes.", { status: 429 });
  const { data } = await admin.rpc("public_lot_certificate", { p_token: token, p_lot: lot });
  if (!data) return new Response("Not found", { status: 404 });
  const cert = data as Certificate;
  const brand = await publicBrand("customer", token);
  return pdfResponse(await renderDoc({ ...certificateSpec(cert, fmtDate, brand.name), brand }), `COA-${cert.lot_no}`);
}
