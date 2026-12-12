"use server";
import { clientIp } from "@/lib/ip";
import { publicBrand } from "@/lib/company-server";
import { supabaseAdmin } from "@/lib/supabase/admin";

export type ContactState = { ok?: string; error?: string };

const KNOWN: [RegExp, string][] = [
  [/write your name/i, "Please write your name."],
  [/WhatsApp number/i, "Please write your WhatsApp number (or an email address)."],
  [/email address/i, "Please check the email address."],
  [/write your message/i, "Please write your message (at most 2000 letters)."],
  [/shop not found/i, "This form is not open right now. Please message us on WhatsApp."],
];

// The website's contact form: a question or a complaint goes to the branch inbox.
// Runs with the service key; the database function checks every field.
export async function sendContact(_prev: ContactState, f: FormData): Promise<ContactState> {
  if (String(f.get("website") ?? "") !== "") return { ok: "Thank you! We will answer soon." }; // bots fill hidden fields
  const admin = supabaseAdmin();
  const ip = await clientIp();
  const { data: allowed } = await admin.rpc("rate_limit_hit", { p_key: `contact-ip:${ip}`, p_max: 5, p_window_seconds: 3600 });
  if (!allowed) return { error: "Too many messages from this phone. Please wait a while or message us on WhatsApp." };
  const topic = ["price", "delivery", "support", "other"].includes(String(f.get("topic"))) ? String(f.get("topic")) : "other";
  const { error } = await admin.rpc("public_inbox_message", {
    p_code: String(f.get("code") ?? "").slice(0, 10),
    p_topic: topic,
    p_name: String(f.get("name") ?? "").trim().slice(0, 120),
    p_phone: String(f.get("phone") ?? "").trim().slice(0, 40) || null,
    p_email: String(f.get("email") ?? "").trim().slice(0, 200) || null,
    p_message: String(f.get("message") ?? "").trim().slice(0, 2100),
  });
  if (error) {
    const hit = KNOWN.find(([re]) => re.test(error.message));
    return { error: hit ? hit[1] : "The message could not be sent. Please try again, or message us on WhatsApp." };
  }
  const H = (await publicBrand("shop", String(f.get("code") ?? "").slice(0, 10))).short_name;
  return { ok: `Thank you! Your message is sent. ${H} will answer you on WhatsApp or by email.` };
}
