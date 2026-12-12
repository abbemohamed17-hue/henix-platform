"use server";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { toBags, toMinor } from "@/lib/money";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim() || null;
const page = (id?: string | null) => (id ? `/price-lists?list=${id}` : "/price-lists");

export async function saveList(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner"] });
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("save_price_list", {
    p_branch: me.branch.id, p_id: s(f, "list_id"), p_name: s(f, "name"), p_active: f.get("is_active") !== "0", p_note: s(f, "note"),
  });
  if (error) back(page(s(f, "list_id")), "err", dbError(t, error.message));
  revalidatePath("/price-lists");
  back(page(data as string), "ok", t("common.saved"));
}

/** All product prices of one list in one save. Empty = the product takes the normal price. */
export async function saveItems(f: FormData) {
  const { t } = await ctx({ roles: ["owner"] });
  const list = String(f.get("list_id"));
  const sb = await supabaseServer();
  for (const p of f.getAll("product_id").map(String)) {
    const text = String(f.get(`price_${p}`) ?? "").trim();
    const before = String(f.get(`was_${p}`) ?? "").trim();
    if (text === before) continue;
    const price = text === "" ? null : toMinor(text);
    if (text !== "" && price === null) back(page(list), "err", t("err.generic", { what: t("common.price") }));
    const { error } = await sb.rpc("set_price_list_item", { p_list: list, p_product: p, p_price_minor: price });
    if (error) back(page(list), "err", dbError(t, error.message));
  }
  revalidatePath("/price-lists");
  back(page(list), "ok", t("common.saved"));
}

export async function addTier(f: FormData) {
  const { t } = await ctx({ roles: ["owner"] });
  const list = String(f.get("list_id"));
  const min = toBags(String(f.get("min_bags") ?? ""));
  const kind = String(f.get("kind"));
  const value = String(f.get("value") ?? "").trim();
  const price = kind === "price" ? toMinor(value) : null;
  const pct = kind === "percent" && /^\d{1,2}$/.test(value) ? Number(value) : null;
  if (!min || (price === null && pct === null)) back(page(list), "err", "Write the bags and a price or a percentage (1 to 90).");
  const sb = await supabaseServer();
  const { error } = await sb.rpc("add_price_list_tier", {
    p_list: list, p_product: s(f, "product_id"), p_min_bags: min, p_price_minor: price, p_percent_off: pct,
  });
  if (error) back(page(list), "err", dbError(t, error.message));
  revalidatePath("/price-lists");
  back(page(list), "ok", t("common.saved"));
}

export async function removeTier(f: FormData) {
  const { t } = await ctx({ roles: ["owner"] });
  const list = String(f.get("list_id"));
  const sb = await supabaseServer();
  const { error } = await sb.rpc("remove_price_list_tier", { p_tier: String(f.get("tier_id")) });
  if (error) back(page(list), "err", dbError(t, error.message));
  revalidatePath("/price-lists");
  back(page(list), "ok", "Volume price removed.");
}

/** Customer card: give the customer a price list (or back to normal prices). Owner only. */
export async function setCustomerList(f: FormData) {
  const { t } = await ctx({ roles: ["owner"] });
  const id = String(f.get("customer_id"));
  const sb = await supabaseServer();
  const { error } = await sb.rpc("set_customer_price_list", { p_customer: id, p_list: s(f, "price_list_id") });
  if (error) back(`/customers/${id}`, "err", dbError(t, error.message));
  revalidatePath(`/customers/${id}`);
  back(`/customers/${id}`, "ok", t("common.saved"));
}
