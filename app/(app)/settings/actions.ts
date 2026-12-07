"use server";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { normalizePhone } from "@/lib/phone";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim() || null;
const phone = (v: string | null) => (v ? normalizePhone(v) : null);

// Owner only (RLS: branches_owner_write). Saves the contact details of the branch shown in the top bar.
export async function saveBranchSettings(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner"] });
  const name = s(f, "name");
  if (!name) back("/settings", "err", "Write the branch name.");
  const email = s(f, "email");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) back("/settings", "err", "The email address does not look right.");
  const whatsapp = phone(s(f, "whatsapp_number"));
  const enabled = f.get("whatsapp_enabled") === "on";
  if (enabled && !whatsapp) back("/settings", "err", "Write the WhatsApp number, or switch the WhatsApp button off.");
  const sb = await supabaseServer();
  const { error } = await sb.from("branches").update({
    name, address: s(f, "address"), email, phone: phone(s(f, "phone")),
    whatsapp_number: whatsapp, whatsapp_enabled: enabled,
  }).eq("id", me.branch.id);
  if (error) back("/settings", "err", dbError(t, error.message));
  revalidatePath("/", "layout");
  back("/settings", "ok", t("common.saved"));
}
