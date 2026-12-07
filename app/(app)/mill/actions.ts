"use server";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { toKg } from "@/lib/mill";
import { toMinor } from "@/lib/money";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim() || null;
const done = (path: string, msg: string): never => { revalidatePath(path); back(path, "ok", msg); };

export async function addSupplier(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "storekeeper"] });
  const name = s(f, "name");
  if (!name) back("/mill/suppliers", "err", "Type the supplier's name.");
  const sb = await supabaseServer();
  const { error } = await sb.from("suppliers").insert({
    branch_id: me.branch.id, name, kind: s(f, "kind") ?? "farmer", phone: s(f, "phone"),
    location: s(f, "location"), note: s(f, "note"),
  });
  if (error) back("/mill/suppliers", "err", dbError(t, error.message));
  done("/mill/suppliers", `${name} added.`);
}

export async function setSupplierPrice(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner"] });
  const supplier = String(f.get("supplier_id"));
  const path = `/mill/suppliers/${supplier}`;
  const price = toMinor(String(f.get("price") ?? ""));
  if (price === null) back(path, "err", "Type the price per kg.");
  const sb = await supabaseServer();
  const { error } = await sb.from("supplier_prices").insert({
    branch_id: me.branch.id, supplier_id: supplier, material_id: s(f, "material_id"),
    price_per_kg_minor: price, currency: me.branch.currency,
  });
  if (error) back(path, "err", dbError(t, error.message));
  done(path, "Price saved.");
}

export async function paySupplier(f: FormData) {
  const { t } = await ctx({ roles: ["owner"] });
  const supplier = String(f.get("supplier_id"));
  const path = `/mill/suppliers/${supplier}`;
  const amount = toMinor(String(f.get("amount") ?? ""));
  if (!amount) back(path, "err", "Type the amount paid.");
  const sb = await supabaseServer();
  const { error } = await sb.rpc("pay_supplier", {
    p_supplier: supplier, p_amount_minor: amount, p_method: s(f, "method") ?? "cash",
    p_reference: s(f, "reference"), p_note: s(f, "note"), p_paid_on: s(f, "paid_on") ?? undefined,
  });
  if (error) back(path, "err", dbError(t, error.message));
  done(path, "Payment recorded.");
}

export async function addDelivery(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "storekeeper", "gate_clerk"] });
  const gross = toKg(f.get("gross_kg"));
  const tare = toKg(f.get("tare_kg")) ?? 0;
  if (!gross || gross <= tare) back("/mill/intake", "err", "Gross weight must be more than the empty truck (tare).");
  const moisture = s(f, "moisture_pct");
  if (moisture && !/^\d{1,2}(\.\d)?$/.test(moisture)) back("/mill/intake", "err", "Moisture is a percent, like 13.5.");
  const sb = await supabaseServer();
  const { data, error } = await sb.from("deliveries").insert({
    branch_id: me.branch.id, supplier_id: s(f, "supplier_id"), material_id: s(f, "material_id"),
    received_on: s(f, "received_on") ?? undefined, vehicle_plate: s(f, "vehicle_plate"), ticket_ref: s(f, "ticket_ref"),
    gross_kg: gross, tare_kg: tare, bag_count: toKg(f.get("bag_count")), moisture_pct: moisture, grade: s(f, "grade"),
  }).select("number, net_kg").single();
  if (error) back("/mill/intake", "err", dbError(t, error.message));
  done("/mill/intake", `${data.number} recorded: ${data.net_kg.toLocaleString("en-US")} kg net. Waiting for the manager to accept.`);
}

export async function decideDelivery(f: FormData) {
  const { t } = await ctx({ roles: ["owner"] });
  const id = String(f.get("delivery_id"));
  const sb = await supabaseServer();
  if (f.get("decision") === "reject") {
    const { error } = await sb.rpc("reject_delivery", { p_delivery: id, p_note: s(f, "note") ?? "" });
    if (error) back("/mill/intake", "err", /why/.test(error.message) ? "Write why the delivery is rejected." : dbError(t, error.message));
    done("/mill/intake", "Delivery rejected. Nothing entered the store.");
  }
  const price = toMinor(String(f.get("price") ?? ""));
  if (price === null) back("/mill/intake", "err", "Type the price per kg.");
  const { error } = await sb.rpc("accept_delivery", { p_delivery: id, p_price_per_kg_minor: price, p_note: s(f, "note") });
  if (error) back("/mill/intake", "err", dbError(t, error.message));
  done("/mill/intake", "Delivery accepted: the kg are in the raw store.");
}

export async function addMaterial(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner"] });
  const name = s(f, "name");
  if (!name) back("/mill/raw-store", "err", "Type the material's name.");
  const bag = s(f, "bag_kg");
  const sb = await supabaseServer();
  const { data, error } = await sb.from("materials").insert({ name, kind: s(f, "kind") ?? "other", bag_kg: bag && /^\d+(\.\d+)?$/.test(bag) ? bag : null })
    .select("id").single();
  if (error) back("/mill/raw-store", "err", /duplicate/.test(error.message) ? `${name} already exists.` : dbError(t, error.message));
  const level = toKg(f.get("reorder_level_kg"));
  if (level) await sb.from("material_branch_settings").insert({ material_id: data.id, branch_id: me.branch.id, reorder_level_kg: level });
  done("/mill/raw-store", `${name} added.`);
}

export async function setReorderLevel(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner"] });
  const level = toKg(f.get("reorder_level_kg"));
  if (level === null) back("/mill/raw-store", "err", "Type the warning level in kg.");
  const sb = await supabaseServer();
  const { error } = await sb.from("material_branch_settings").upsert({ material_id: s(f, "material_id"), branch_id: me.branch.id, reorder_level_kg: level });
  if (error) back("/mill/raw-store", "err", dbError(t, error.message));
  done("/mill/raw-store", "Warning level saved.");
}
