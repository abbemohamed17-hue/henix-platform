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
  return /^\/(crm(\?[\w=&%.-]*)?|customers\/[0-9a-f-]{36})$/.test(s) ? s : `/customers/${id}`;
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
export async function noteMessageSent(customerId: string, via: "whatsapp" | "sms" | "email", label: string, text: string) {
  try {
    await ctx({ roles: ["owner", "sales_clerk"] });
    if (!/^[0-9a-f-]{36}$/i.test(customerId)) return;
    const sb = await supabaseServer();
    await sb.rpc("log_customer_contact", {
      p_customer: customerId, p_kind: via === "email" ? "note" : "whatsapp", p_outcome: null,
      p_body: `${via === "sms" ? "SMS" : via === "email" ? "Email" : "WhatsApp"} sent: ${label.slice(0, 60)}. ${text}`.slice(0, 1000), p_follow_up_on: null,
    });
    revalidatePath("/crm");
    revalidatePath(`/customers/${customerId}`);
  } catch {
    // the message itself was sent; a failed note must not block staff
  }
}

const STAGE_KEYS = ["lead", "interested", "ready", "customer", "lost"];
const SOURCE_KEYS = ["whatsapp", "webshop", "walk_in", "referral", "visit", "phone", "market", "other"];
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

/** Add a potential customer (lead). */
export async function createLead(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const source = str(f, "source");
  const stage = str(f, "stage") || "lead";
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("create_lead", {
    p_branch: me.branch.id, p_name: str(f, "name"), p_company: str(f, "company"), p_phone: str(f, "phone"),
    p_email: str(f, "email"), p_location: str(f, "location"), p_source: SOURCE_KEYS.includes(source) ? source : null,
    p_stage: ["lead", "interested", "ready"].includes(stage) ? stage : "lead", p_note: str(f, "note"),
  });
  if (error) back("/crm?tab=leads", "err", dbError(t, error.message));
  revalidatePath("/crm");
  back(`/customers/${data}`, "ok", "Lead added. Send the first message below.");
}

/** Move a customer or lead to another stage. */
export async function setStage(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const id = str(f, "customer_id");
  const stage = str(f, "stage");
  const to = safeBack(f.get("back"), id);
  if (!STAGE_KEYS.includes(stage)) back(to, "err", "Unknown stage.");
  const sb = await supabaseServer();
  const { error } = await sb.from("customers").update({ stage, lost_reason: stage === "lost" ? str(f, "lost_reason").slice(0, 300) || null : null }).eq("id", id);
  if (error) back(to, "err", dbError(t, error.message));
  revalidatePath("/crm");
  revalidatePath(`/customers/${id}`);
  back(to, "ok", "Stage saved.");
}

/** Company, email, contact person, source and salesperson of a customer. */
export async function updateCrmDetails(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const id = str(f, "customer_id");
  const source = str(f, "source");
  const email = str(f, "email").toLowerCase();
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) back(`/customers/${id}`, "err", "That email address does not look right.");
  const staff = str(f, "assigned_staff_id");
  const sb = await supabaseServer();
  const { error } = await sb.from("customers").update({
    company: str(f, "company").slice(0, 120) || null, email: email || null,
    contact_person: str(f, "contact_person").slice(0, 120) || null,
    source: SOURCE_KEYS.includes(source) ? source : null,
    assigned_staff_id: /^[0-9a-f-]{36}$/i.test(staff) ? staff : null,
  }).eq("id", id);
  if (error) back(`/customers/${id}`, "err", dbError(t, error.message));
  revalidatePath("/crm");
  revalidatePath(`/customers/${id}`);
  back(`/customers/${id}`, "ok", t("common.saved"));
}

/** Owner: monthly sales target for the branch or one salesperson (empty = remove). */
export async function setTarget(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner"] });
  const month = str(f, "month");
  const staff = str(f, "staff_id");
  const raw = str(f, "target").replace(/[, ]/g, "");
  const to = `/crm?tab=sales&month=${/^\d{4}-\d{2}$/.test(month) ? month : ""}`;
  if (raw && !/^\d{1,12}(\.\d{1,2})?$/.test(raw)) back(to, "err", "Write the target as a number.");
  const sb = await supabaseServer();
  const { error } = await sb.rpc("set_sales_target", {
    p_branch: me.branch.id, p_month: `${month}-01`, p_staff: /^[0-9a-f-]{36}$/i.test(staff) ? staff : null,
    p_target_minor: raw ? Math.round(Number(raw) * 100) : null,
  });
  if (error) back(to, "err", dbError(t, error.message));
  revalidatePath("/crm");
  back(to, "ok", "Target saved.");
}
