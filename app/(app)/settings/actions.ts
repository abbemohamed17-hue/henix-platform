"use server";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { normalizePhone } from "@/lib/phone";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { checkCompanyForm } from "@/lib/company";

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

// Owner only (set_company_settings checks it): name, logo and colours of the owner's own company.
export async function saveCompanySettings(f: FormData) {
  const { t } = await ctx({ roles: ["owner"] });
  const v = {
    name: s(f, "company_name") ?? "", short_name: s(f, "short_name") ?? "", logo_url: s(f, "logo_url") ?? "",
    primary_color: (s(f, "primary_color") ?? "").toUpperCase(), accent_color: (s(f, "accent_color") ?? "").toUpperCase(),
  };
  const bad = checkCompanyForm(v);
  if (bad) back("/settings", "err", bad);
  const companyPhone = phone(s(f, "company_phone"));
  if (companyPhone && !PHONE_OK.test(companyPhone)) back("/settings", "err", PHONE_MSG);
  const companyWa = phone(s(f, "company_whatsapp"));
  if (companyWa && !PHONE_OK.test(companyWa)) back("/settings", "err", PHONE_MSG);
  const sb = await supabaseServer();
  const { error } = await sb.rpc("set_company_settings", {
    p_name: v.name, p_short_name: v.short_name, p_logo_url: v.logo_url || null,
    p_primary_color: v.primary_color, p_accent_color: v.accent_color, p_phone: companyPhone, p_whatsapp: companyWa,
  });
  if (error) back("/settings", "err", dbError(t, error.message));
  revalidatePath("/", "layout");
  back("/settings", "ok", t("company.saved"));
}
