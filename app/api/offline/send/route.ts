import { revalidatePath } from "next/cache";
import { dbError } from "@/lib/i18n";
import { isKey, type SendOutcome } from "@/lib/offline-queue";
import { isFinalDbError, parsePayment, parseSale } from "@/lib/offline-payload";
import { getMe, getT } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

// Receives one sale or payment that was saved on a phone (lib/offline-queue). The phone sends the
// same key again when it did not get an answer; the database (post_counter_sale_once,
// record_payment_once) does the work once per key and returns the first result after.
// Answers are JSON SendOutcome; nothing is cached (the service worker never touches /api).

const json = (o: SendOutcome, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export async function POST(req: Request) {
  // same-site only: a page on another site cannot make a logged-in phone sell
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!origin || !host || new URL(origin).host !== host) return new Response("Forbidden", { status: 403 });
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) return new Response("Unsupported", { status: 415 });

  const me = await getMe();
  if (!me) return json({ type: "signed_out" }, 401);
  if (me.role !== "owner" && me.role !== "sales_clerk") return json({ type: "rejected", error: "Only the owner and sales clerks can sell or take payments." });
  const t = await getT();

  let body: { key?: unknown; kind?: unknown; payload?: unknown; savedAt?: unknown };
  try { body = await req.json(); } catch { return json({ type: "rejected", error: "The saved item could not be read." }); }
  if (!isKey(body.key)) return json({ type: "rejected", error: "The saved item has no key." });
  const key = body.key.toLowerCase();
  const savedAt = typeof body.savedAt === "number" && Number.isFinite(body.savedAt) ? new Date(body.savedAt).toISOString() : null;
  const sb = await supabaseServer();

  const fail = (e: { message: string; code?: string }): SendOutcome =>
    isFinalDbError(e.code) ? { type: "rejected", error: dbError(t, e.message) } : { type: "offline", error: "The server did not answer. It will try again." };

  if (body.kind === "counter_sale") {
    const p = parseSale(body.payload);
    if (!p.ok) return json({ type: "rejected", error: p.error });
    const s = p.value;
    // owner's "let this one through" for a blocked customer: a one-time pass, withdrawn after
    let pass: string | null = null;
    if (s.credit_override && me.role === "owner" && s.customer_id) {
      const { data } = await sb.rpc("allow_credit_once", { p_customer: s.customer_id, p_reason: s.override_reason ?? "" });
      pass = (data as string | null) ?? null;
    }
    const { data, error } = await sb.rpc("post_counter_sale_once", {
      p_key: key, p_branch: s.branch_id, p_lines: s.lines, p_customer: s.customer_id,
      p_method: s.method === "credit" ? null : s.method, p_reference: s.reference, p_paid_minor: s.paid_minor,
      p_terms_days: s.terms_days, p_saved_at: savedAt,
    });
    if (pass) await sb.rpc("withdraw_credit_pass", { p_pass: pass });
    if (error) return json(fail(error));
    revalidatePath("/stock");
    return json({ type: "ok", result: data as Record<string, unknown> });
  }

  if (body.kind === "payment") {
    const p = parsePayment(body.payload);
    if (!p.ok) return json({ type: "rejected", error: p.error });
    const v = p.value;
    const { data, error } = await sb.rpc("record_payment_once", {
      p_key: key, p_customer: v.customer_id, p_amount_minor: v.amount_minor, p_method: v.method,
      p_invoice: v.invoice_id, p_reference: v.reference, p_paid_on: v.paid_on, p_saved_at: savedAt,
    });
    if (error) return json(fail(error));
    revalidatePath("/money");
    return json({ type: "ok", result: data as Record<string, unknown> });
  }

  return json({ type: "rejected", error: "Unknown kind of saved item." });
}
