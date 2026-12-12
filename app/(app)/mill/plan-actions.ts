"use server";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { millSettings } from "@/lib/mill-plan-data";
import { toMinor } from "@/lib/money";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

// Owner settings for /mill/cost and /mill/buy. Every write goes through a database function
// that checks owner + mill branch again and is written to the audit log.

const pct = (v: FormDataEntryValue | null): number | null => {
  const s = String(v ?? "").trim().replace(/%$/, "");
  return /^-?\d{1,3}$/.test(s) && Math.abs(Number(s)) <= 100 ? Number(s) : null;
};
const path = (f: FormData, fallback: string) => {
  const p = String(f.get("back") ?? "");
  return p === "/mill/cost" || p === "/mill/buy" ? p : fallback;
};

export async function saveMillPlanSettings(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner"] });
  const to = path(f, "/mill/cost");
  const sb = await supabaseServer();
  const cur = await millSettings(sb, me.branch.id);
  const m = f.has("margin_alert_pct") ? pct(f.get("margin_alert_pct")) : cur.marginPct;
  if (m === null) back(to, "err", "Type the margin alert as a whole percent, like 15.");
  const daysRaw = String(f.get("cover_days") ?? "").trim();
  const days = f.has("cover_days") ? (/^\d{1,3}$/.test(daysRaw) ? Number(daysRaw) : null) : cur.coverDays;
  if (days === null || days < 1 || days > 365) back(to, "err", "Days to cover is a whole number from 1 to 365.");
  const { error } = await sb.rpc("set_mill_plan_settings", { p_branch: me.branch.id, p_margin_alert_pct: m, p_cover_days: days });
  if (error) back(to, "err", dbError(t, error.message));
  revalidatePath(to);
  back(to, "ok", "Settings saved.");
}

export async function saveProductMarginAlert(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner"] });
  const raw = String(f.get("margin_alert_pct") ?? "").trim();
  const m = raw === "" ? null : pct(raw);
  if (raw !== "" && m === null) back("/mill/cost", "err", "Type the margin alert as a whole percent, like 15, or leave it empty.");
  const sb = await supabaseServer();
  const { error } = await sb.rpc("set_product_margin_alert", { p_branch: me.branch.id, p_product: String(f.get("product_id")), p_margin_alert_pct: m });
  if (error) back("/mill/cost", "err", dbError(t, error.message));
  revalidatePath("/mill/cost");
  back("/mill/cost", "ok", m === null ? "The product uses the mill's margin alert again." : "Margin alert saved for the product.");
}

export async function saveRawPriceOverride(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner"] });
  const raw = String(f.get("price") ?? "").trim();
  const price = raw === "" ? null : toMinor(raw);
  if (raw !== "" && price === null) back("/mill/cost", "err", "Type the price per kg, like 42.50, or leave it empty to use the last intake price.");
  const sb = await supabaseServer();
  const { error } = await sb.rpc("set_raw_price_override", { p_branch: me.branch.id, p_material: String(f.get("material_id")), p_price_per_kg_minor: price });
  if (error) back("/mill/cost", "err", dbError(t, error.message));
  revalidatePath("/mill/cost");
  back("/mill/cost", "ok", price === null ? "Back to the last intake price." : "Price per kg saved.");
}
