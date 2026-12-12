"use server";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

const KINDS = ["call", "whatsapp", "visit", "note"];
const OUTCOMES = ["ordered", "will_order", "no_answer", "not_now", "complaint", "paid", "promised_to_pay"];

/** Only paths inside the CRM or a customer card may be returned to. */
const safeBack = (v: FormDataEntryValue | null, id: string) => {
  const s = String(v ?? "");
  return /^\/(crm(\?[\w=&-]*)?|customers\/[0-9a-f-]{36})$/.test(s) ? s : `/customers/${id}`;
};

/** Log a call, WhatsApp, visit or note with an optional follow-up date (closes older follow-ups). */
export async function logContact(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const id = String(f.get("customer_id") ?? "");
  const to = safeBack(f.get("back"), id);
  const kind = String(f.get("kind") ?? "call");
  const outcome = String(f.get("outcome") ?? "");
  const body = String(f.get("body") ?? "").slice(0, 1000);
  let follow = String(f.get("follow_up_on") ?? "");
  const inDays = Number(f.get("in_days") ?? 0);
  if (!follow && inDays > 0 && inDays <= 366) {
    const d = new Date(Date.now() + 3 * 3600_000); // East Africa date
    d.setUTCDate(d.getUTCDate() + inDays);
    follow = d.toISOString().slice(0, 10);
  }
  if (!KINDS.includes(kind) || (outcome && !OUTCOMES.includes(outcome))) back(to, "err", "Pick how you contacted the customer.");
  const sb = await supabaseServer();
  const { error } = await sb.rpc("log_customer_contact", {
    p_customer: id, p_kind: kind, p_outcome: outcome || null, p_body: body || null,
    p_follow_up_on: /^\d{4}-\d{2}-\d{2}$/.test(follow) ? follow : null,
  });
  if (error) back(to, "err", dbError(t, error.message));
  revalidatePath("/crm");
  revalidatePath(`/customers/${id}`);
  back(to, "ok", follow ? `Saved. Reminder on ${follow}.` : "Saved.");
}

/** Tick a follow-up as done without logging a new contact. */
export async function finishFollowUp(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const id = String(f.get("customer_id") ?? "");
  const to = safeBack(f.get("back"), id);
  const sb = await supabaseServer();
  const { error } = await sb.rpc("finish_follow_up", { p_contact: String(f.get("contact_id") ?? "") });
  if (error) back(to, "err", dbError(t, error.message));
  revalidatePath("/crm");
  revalidatePath(`/customers/${id}`);
  back(to, "ok", "Follow-up done.");
}

/** A ready message was opened in WhatsApp or SMS: note it on the customer (closes open follow-ups). Never throws. */
export async function noteMessageSent(customerId: string, via: "whatsapp" | "sms", label: string, text: string) {
  try {
    await ctx({ roles: ["owner", "sales_clerk"] });
    if (!/^[0-9a-f-]{36}$/i.test(customerId)) return;
    const sb = await supabaseServer();
    await sb.rpc("log_customer_contact", {
      p_customer: customerId, p_kind: "whatsapp", p_outcome: null,
      p_body: `${via === "sms" ? "SMS" : "WhatsApp"} sent: ${label.slice(0, 60)}. ${text}`.slice(0, 1000), p_follow_up_on: null,
    });
    revalidatePath("/crm");
    revalidatePath(`/customers/${customerId}`);
  } catch {
    // the message itself was sent; a failed note must not block staff
  }
}
