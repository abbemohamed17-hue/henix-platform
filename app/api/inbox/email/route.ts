import { NextResponse, type NextRequest } from "next/server";
import { parseInbound, sameSecret } from "@/lib/inbound-email";
import { supabaseAdmin } from "@/lib/supabase/admin";

// Incoming email for a branch inbox. A mail service (Cloudflare Email Routing, Postmark, SendGrid,
// Mailgun, Zapier, Make) posts each new email here. Protected by INBOX_WEBHOOK_SECRET, sent as the
// x-inbox-key header or ?key=. Without the secret set, the address is closed.
export const dynamic = "force-dynamic";

const MAX_BYTES = 1_000_000;

export async function POST(req: NextRequest) {
  const secret = process.env.INBOX_WEBHOOK_SECRET ?? "";
  const given = req.headers.get("x-inbox-key") ?? req.nextUrl.searchParams.get("key") ?? "";
  if (!secret || !sameSecret(given, secret)) return NextResponse.json({ error: "not allowed" }, { status: 401 });

  const code = (req.nextUrl.searchParams.get("branch") ?? "").slice(0, 10);
  if (!/^[a-z]{2,10}$/i.test(code)) return NextResponse.json({ error: "branch missing" }, { status: 400 });
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES) return NextResponse.json({ error: "too large" }, { status: 413 });

  let bag: Record<string, unknown> = {};
  try {
    const type = req.headers.get("content-type") ?? "";
    if (type.includes("application/json")) bag = (await req.json()) as Record<string, unknown>;
    else if (type.includes("form")) {
      const f = await req.formData();
      for (const [k, v] of f.entries()) if (typeof v === "string") bag[k] = v; // attachments are not kept
    } else return NextResponse.json({ error: "send JSON or a form" }, { status: 415 });
  } catch {
    return NextResponse.json({ error: "could not read the email" }, { status: 400 });
  }

  const m = parseInbound(bag);
  if (!m.fromEmail && !m.body && !m.subject) return NextResponse.json({ error: "empty email" }, { status: 400 });
  const { data, error } = await supabaseAdmin().rpc("inbox_receive_email", {
    p_code: code, p_from_name: m.fromName, p_from_email: m.fromEmail, p_subject: m.subject, p_body: m.body, p_message_id: m.messageId,
  });
  if (error) return NextResponse.json({ error: /branch not found/.test(error.message) ? "branch not found" : "could not store" }, { status: 400 });
  return NextResponse.json({ ok: true, stored: data === true });
}
