import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { sameSecret } from "@/lib/inbound-email";
import { ACCEPT, callerIp, CONFIRMED, mpesaConfig, parseC2B, REJECT_AMOUNT } from "@/lib/mpesa";
import { supabaseAdmin } from "@/lib/supabase/admin";

const MAX_BYTES = 20_000;

type Kind = "validation" | "confirmation";

/**
 * One handler for the Daraja C2B callbacks. The secret comes from the path (/api/paybill/<secret>/...,
 * the URL registered with Safaricom, which must not contain the word "mpesa") or, on /api/mpesa/...,
 * from the x-henix-key header or ?key=. Off (404) unless MPESA_ENABLED=1 and MPESA_WEBHOOK_SECRET is set.
 */
export async function handleC2B(req: NextRequest, kind: Kind, pathKey?: string) {
  const cfg = mpesaConfig(process.env);
  if (!cfg) return NextResponse.json({ error: "M-Pesa is off" }, { status: 404 });
  const given = pathKey ?? req.headers.get("x-henix-key") ?? req.nextUrl.searchParams.get("key") ?? "";
  if (!sameSecret(given, cfg.secret)) return NextResponse.json({ error: "not allowed" }, { status: 401 });
  if (cfg.allowedIps) {
    const ip = callerIp(req.headers.get("x-forwarded-for"), req.headers.get("x-real-ip"));
    if (!cfg.allowedIps.includes(ip)) return NextResponse.json({ error: "not allowed" }, { status: 403 });
  }
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES) return NextResponse.json({ error: "too large" }, { status: 413 });

  let body: unknown;
  try {
    const text = await req.text();
    if (text.length > MAX_BYTES) return NextResponse.json({ error: "too large" }, { status: 413 });
    body = JSON.parse(text);
  } catch {
    return kind === "validation" ? NextResponse.json(REJECT_AMOUNT) : NextResponse.json({ error: "send JSON" }, { status: 400 });
  }
  const parsed = parseC2B(body);
  // Validation: accept every well-formed payment. A typo in the account number must not send the
  // customer's money back; unmatched payments go to the owner's list instead.
  if (kind === "validation") return NextResponse.json(parsed.ok ? ACCEPT : REJECT_AMOUNT);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const { error } = await supabaseAdmin().rpc("mpesa_receive", {
    p_branch_code: cfg.branchCode, p_tx: parsed.tx, p_raw: body,
  });
  // 500 makes Safaricom send it again later; storing is idempotent on TransID
  if (error) return NextResponse.json({ error: "could not store" }, { status: 500 });
  return NextResponse.json(CONFIRMED);
}
