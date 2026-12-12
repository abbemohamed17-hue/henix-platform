"use server";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { toMinor } from "@/lib/money";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

export async function addProduct(f: FormData) {
  const { t } = await ctx({ roles: ["owner"] });
  const sb = await supabaseServer();
  const { error } = await sb.from("products").insert({
    name: String(f.get("name")).trim(), name_so: String(f.get("name_so") ?? "").trim() || null,
    bag_size_kg: Number(f.get("bag_size_kg")), import_name: String(f.get("import_name")).trim(),
  });
  if (error) back("/products", "err", dbError(t, error.message));
  revalidatePath("/products");
  back("/products", "ok", t("common.saved"));
}

export async function setPrice(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner"] });
  const minor = toMinor(String(f.get("price")));
  if (minor === null) back("/products", "err", t("err.generic", { what: "price" }));
  const sb = await supabaseServer();
  const { error } = await sb.from("product_prices").insert({
    product_id: String(f.get("product_id")), branch_id: me.branch.id, price_minor: minor, currency: me.branch.currency,
  });
  if (error) back("/products", "err", dbError(t, error.message));
  revalidatePath("/products");
  back("/products", "ok", t("common.saved"));
}

export async function setReorder(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner"] });
  const sb = await supabaseServer();
  const { error } = await sb.from("product_branch_settings").upsert({
    product_id: String(f.get("product_id")), branch_id: me.branch.id,
    reorder_level_bags: Math.max(0, Math.floor(Number(f.get("reorder")) || 0)),
    is_sold_here: f.get("is_sold_here") === "on",
  });
  if (error) back("/products", "err", dbError(t, error.message));
  revalidatePath("/products");
  back("/products", "ok", t("common.saved"));
}

export async function setShelfLife(f: FormData) {
  const { t } = await ctx({ roles: ["owner"] });
  const days = String(f.get("shelf_life_days") ?? "").trim();
  if (!/^\d{1,4}$/.test(days) || Number(days) < 1 || Number(days) > 3650) back("/products", "err", t("err.generic", { what: "days" }));
  const sb = await supabaseServer();
  const { error } = await sb.from("products").update({ shelf_life_days: Number(days) }).eq("id", String(f.get("product_id")));
  if (error) back("/products", "err", dbError(t, error.message));
  revalidatePath("/products");
  back("/products", "ok", t("common.saved"));
}

export async function setProductActive(f: FormData) {
  const { t } = await ctx({ roles: ["owner"] });
  const sb = await supabaseServer();
  await sb.from("products").update({ is_active: f.get("active") === "1" }).eq("id", String(f.get("product_id")));
  revalidatePath("/products");
  back("/products", "ok", t("common.saved"));
}

/** Owner: the KRA eTIMS codes of a product (Kenya invoices). Empty fields clear the value. */
export async function setEtimsCodes(f: FormData) {
  const { t } = await ctx({ roles: ["owner"] });
  const cls = String(f.get("etims_item_class_code") ?? "").trim();
  const tax = String(f.get("etims_tax_type") ?? "").trim().toUpperCase();
  const code = String(f.get("etims_item_code") ?? "").trim().toUpperCase();
  if (cls && !/^\d{2,10}$/.test(cls)) back("/products", "err", "The item classification code is 2 to 10 digits (KRA list).");
  if (tax && !["A", "B", "C", "D", "E"].includes(tax)) back("/products", "err", "Choose a tax type A to E.");
  if (code && !/^[A-Z0-9]{1,20}$/.test(code)) back("/products", "err", "The KRA item code is up to 20 letters and digits.");
  const sb = await supabaseServer();
  const { error } = await sb.from("products").update({
    etims_item_class_code: cls || null, etims_tax_type: tax || null, etims_item_code: code || null,
  }).eq("id", String(f.get("product_id")));
  if (error) back("/products", "err", dbError(t, error.message));
  revalidatePath("/products");
  back("/products", "ok", t("common.saved"));
}
