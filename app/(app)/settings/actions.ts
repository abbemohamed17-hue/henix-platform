"use server";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { normalizePhone } from "@/lib/phone";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim() || null;
const phone = (v: string | null) => (v ? normalizePhone(v) : null);
const PHONE_OK = /^\+\d{9,15}$/;
const PHONE_MSG = "Type the number with country code, e.g. +254 712 345 678.";

// Owner only (RLS: branches_owner_write). Saves the contact details of the branch shown in the top bar.
export async function saveBranchSettings(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner"] });
  const name = s(f, "name");
  if (!name) back("/settings", "err", "Write the branch name.");
  const email = s(f, "email");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) back("/settings", "err", "The email address does not look right.");
  const whatsapp = phone(s(f, "whatsapp_number"));
  if (whatsapp && !PHONE_OK.test(whatsapp)) back("/settings", "err", PHONE_MSG);
  const branchPhone = phone(s(f, "phone"));
  if (branchPhone && !PHONE_OK.test(branchPhone)) back("/settings", "err", PHONE_MSG);
  const enabled = f.get("whatsapp_enabled") === "on";
  if (enabled && !whatsapp) back("/settings", "err", "Write the WhatsApp number, or switch the WhatsApp button off.");
  const sb = await supabaseServer();
  const { error } = await sb.from("branches").update({
    name, address: s(f, "address"), email, phone: branchPhone,
    whatsapp_number: whatsapp, whatsapp_enabled: enabled,
  }).eq("id", me.branch.id);
  if (error) back("/settings", "err", dbError(t, error.message));
  revalidatePath("/", "layout");
  back("/settings", "ok", t("common.saved"));
}
