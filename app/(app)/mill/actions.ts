"use server";
import { requestId } from "@/lib/request";
import { todayLocal } from "@/lib/format";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { toKg } from "@/lib/mill";
import { toMinor } from "@/lib/money";
import { recordHandler, requireStaffNo } from "@/lib/handler";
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
    p_reference: s(f, "reference"), p_note: s(f, "note"), p_paid_on: s(f, "paid_on") ?? todayLocal(),
    p_request: requestId(f),
  });
  if (error) back(path, "err", dbError(t, error.message));
  done(path, "Payment recorded.");
}

import { AFLATOXIN_LIMIT_PPB } from "@/lib/quality";

export async function addDelivery(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "storekeeper", "gate_clerk"] });
  const gross = toKg(f.get("gross_kg"));
  const tare = toKg(f.get("tare_kg")) ?? 0;
  if (!gross || gross <= tare) back("/mill/intake", "err", "Gross weight must be more than the empty truck (tare).");
  const moisture = s(f, "moisture_pct");
  if (moisture && !/^\d{1,2}(\.\d)?$/.test(moisture)) back("/mill/intake", "err", "Moisture is a percent, like 13.5.");
  const afla = s(f, "aflatoxin_ppb");
  if (afla && !/^\d{1,4}(\.\d)?$/.test(afla)) back("/mill/intake", "err", "Aflatoxin is in ppb (µg/kg), like 4.5.");
  const sb = await supabaseServer();
  const { data, error } = await sb.from("deliveries").insert({
    branch_id: me.branch.id, supplier_id: s(f, "supplier_id"), material_id: s(f, "material_id"),
    received_on: s(f, "received_on") ?? undefined, vehicle_plate: s(f, "vehicle_plate"), ticket_ref: s(f, "ticket_ref"),
    gross_kg: gross, tare_kg: tare, bag_count: toKg(f.get("bag_count")), moisture_pct: moisture, aflatoxin_ppb: afla, grade: s(f, "grade"),
  }).select("id, number, net_kg, bag_count").single();
  if (error) back("/mill/intake", "err", dbError(t, error.message));
  let extra = "";
  const notice = s(f, "notice_id");
  if (notice) {
    const { data: n } = await sb.from("supplier_notices").select("bags").eq("id", notice).maybeSingle();
    await sb.rpc("close_notice", { p_notice: notice, p_delivery: data.id, p_status: "received" });
    if (n?.bags && data.bag_count != null && data.bag_count !== n.bags) {
      extra = ` Bags do not match the notice: announced ${n.bags}, counted ${data.bag_count}.`;
      await sb.rpc("add_log", { p_branch: me.branch.id, p_category: "stock", p_body: `${data.number}: supplier announced ${n.bags} bags, gate counted ${data.bag_count}.`, p_shift: null });
    }
  }
  if (afla && Number(afla) > AFLATOXIN_LIMIT_PPB) {
    extra += ` Aflatoxin ${afla} ppb is above ${AFLATOXIN_LIMIT_PPB} ppb: check before accepting.`;
    await sb.rpc("add_log", { p_branch: me.branch.id, p_category: "quality", p_body: `${data.number}: aflatoxin ${afla} ppb, above the ${AFLATOXIN_LIMIT_PPB} ppb limit.`, p_shift: null });
  }
  done("/mill/intake", `${data.number} recorded: ${data.net_kg.toLocaleString("en-US")} kg net. Waiting for the manager to accept.${extra}`);
}

export async function cancelNotice(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "storekeeper", "gate_clerk"] });
  const sb = await supabaseServer();
  const { error } = await sb.rpc("close_notice", { p_notice: s(f, "notice_id"), p_delivery: null, p_status: "cancelled" });
  if (error) back("/mill/intake", "err", dbError(t, error.message));
  done("/mill/intake", "Notice closed.");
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

export async function createRecipe(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner"] });
  const product = s(f, "product_id");
  const mats = f.getAll("material_id").map(String);
  const kgs = f.getAll("kg_per_tonne").map((x) => String(x).trim());
  const lines = mats.map((m, i) => ({ m, kg: kgs[i] })).filter((l) => l.m && l.kg);
  if (!product || !lines.length) back("/mill/recipes", "err", "Pick the product and at least one material with kg per tonne.");
  if (lines.some((l) => !/^\d+(\.\d{1,2})?$/.test(l.kg) || Number(l.kg) <= 0)) back("/mill/recipes", "err", "Kg per tonne must be a number above 0.");
  if (new Set(lines.map((l) => l.m)).size !== lines.length) back("/mill/recipes", "err", "Each material only once per recipe.");
  const totalKg = lines.reduce((a, l) => a + Math.round(Number(l.kg) * 100), 0) / 100;
  if (Math.abs(totalKg - 1000) > 1) back("/mill/recipes", "err", `A recipe must add up to 1000 kg per tonne. This one adds up to ${totalKg} kg.`);
  const sb = await supabaseServer();
  const { data: prev } = await sb.from("recipes").select("version").eq("branch_id", me.branch.id).eq("product_id", product)
    .order("version", { ascending: false }).limit(1);
  const version = (prev?.[0]?.version ?? 0) + 1;
  const { data: r, error } = await sb.from("recipes").insert({ branch_id: me.branch.id, product_id: product, version, note: s(f, "note") }).select("id").single();
  if (error) back("/mill/recipes", "err", dbError(t, error.message));
  const { error: e2 } = await sb.from("recipe_lines").insert(lines.map((l) => ({ recipe_id: r.id, branch_id: me.branch.id, material_id: l.m, kg_per_tonne: l.kg })));
  if (e2) back("/mill/recipes", "err", dbError(t, e2.message));
  await sb.from("recipes").update({ is_active: false }).eq("branch_id", me.branch.id).eq("product_id", product).neq("id", r.id);
  done("/mill/recipes", `Recipe version ${version} saved and in use.`);
}

export async function createBatch(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "production_operator"] });
  const bags = toKg(f.get("bags"));
  if (!bags) back("/mill/production", "err", "Type the bags produced.");
  const product = s(f, "product_id");
  const sb = await supabaseServer();
  const { data: recipe } = await sb.from("recipes").select("id").eq("branch_id", me.branch.id).eq("product_id", product)
    .eq("is_active", true).order("version", { ascending: false }).limit(1).maybeSingle();
  const { data: id, error } = await sb.rpc("create_batch", {
    p_branch: me.branch.id, p_product: product, p_bags: bags, p_recipe: recipe?.id ?? null,
    p_produced_on: s(f, "produced_on") ?? undefined, p_note: s(f, "note"),
  });
  if (error) back("/mill/production", "err", dbError(t, error.message));
  revalidatePath("/mill/production");
  back(`/mill/production/${id}`, "ok", recipe ? "Draft batch made from the recipe. Check the kg really used, then post." : "Draft batch made. No recipe yet: add the raw materials used, then post.");
}

export async function saveBatchInputs(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "production_operator"] });
  const batch = String(f.get("batch_id"));
  const path = `/mill/production/${batch}`;
  const sb = await supabaseServer();
  const ids = f.getAll("input_id").map(String);
  const qty = f.getAll("qty_kg").map((x) => toKg(x));
  for (let i = 0; i < ids.length; i++) {
    const q = qty[i];
    const { error } = q ? await sb.from("batch_inputs").update({ qty_kg: q }).eq("id", ids[i])
      : await sb.from("batch_inputs").delete().eq("id", ids[i]);
    if (error) back(path, "err", dbError(t, error.message));
  }
  const addMat = s(f, "add_material_id");
  const addKg = toKg(f.get("add_qty_kg"));
  if (addMat && addKg) {
    const { error } = await sb.from("batch_inputs").insert({ batch_id: batch, branch_id: me.branch.id, material_id: addMat, qty_kg: addKg });
    if (error) back(path, "err", /duplicate/.test(error.message) ? "That material is already on the batch: change its kg." : dbError(t, error.message));
  }
  done(path, "Saved.");
}

export async function postBatch(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "production_operator"] });
  const batch = String(f.get("batch_id"));
  const path = `/mill/production/${batch}`;
  const staffNo = await requireStaffNo(me.branch.id, s(f, "staff_no"), path);
  const sb = await supabaseServer();
  const { error } = await sb.rpc("post_batch", { p_batch: batch });
  if (error) {
    const m = /not enough (.*)/.exec(error.message);
    back(path, "err", m ? `Not enough ${m[1]}` : dbError(t, error.message));
  }
  await recordHandler("batches", batch, staffNo);
  revalidatePath("/mill/production");
  done(path, "Batch posted: raw kg left the store and the bags are in the finished goods store.");
}

export async function shipTruck(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "storekeeper"] });
  const products = f.getAll("product_id").map(String);
  const bags = f.getAll("bags").map((x) => toKg(x) ?? 0);
  const lines = products.map((p, i) => ({ product_id: p, bags: bags[i] })).filter((l) => l.bags > 0);
  if (!lines.length) back("/mill/cargo", "err", "Type the bags loaded for at least one product.");
  const rate = s(f, "rate");
  if (rate && !/^\d+(\.\d{1,4})?$/.test(rate)) back("/mill/cargo", "err", "The exchange rate is a number, like 129.50.");
  const staffNo = await requireStaffNo(me.branch.id, s(f, "staff_no"), "/mill/cargo");
  const sb = await supabaseServer();
  const { data: id, error } = await sb.rpc("ship_to_branch", {
    p_from: me.branch.id, p_to: s(f, "to_branch_id"), p_truck: s(f, "truck_plate") ?? "", p_driver: s(f, "driver"),
    p_driver_phone: s(f, "driver_phone"), p_waybill: s(f, "waybill"), p_rate_per_usd: rate, p_lines: lines, p_note: s(f, "note"),
    p_request: requestId(f),
  });
  if (error) {
    const m = /not enough stock: (.*)/.exec(error.message);
    back("/mill/cargo", "err", m ? `Not enough in store: ${m[1]}` : /exchange rate|truck plate/.test(error.message) ? `Please ${error.message}.` : dbError(t, error.message));
  }
  await recordHandler("shipments", id, staffNo);
  revalidatePath("/mill/cargo");
  back(`/mill/cargo/${id}`, "ok", "Truck loaded. The bags left the Nairobi store and Mogadishu sees the shipment to receive.");
}

// ---- maintenance
const MAINT = ["owner", "storekeeper", "production_operator", "mechanic"] as const;

export async function addMachine(f: FormData) {
  const { me, t } = await ctx({ roles: [...MAINT] });
  const code = s(f, "code"), name = s(f, "name");
  if (!code || !name) back("/mill/machines", "err", "Type a code and a name.");
  const every = Number(s(f, "service_every_days") ?? "") || null;
  const next = every ? todayLocal(new Date(Date.now() + every * 864e5)) : null;
  const { error } = await (await supabaseServer()).from("machines").insert({
    branch_id: me.branch.id, code, name, area: s(f, "area"), service_every_days: every, next_service_on: s(f, "next_service_on") ?? next,
  });
  if (error) back("/mill/machines", "err", dbError(t, error.message));
  done("/mill/machines", `${name} added.`);
}

export async function reportFault(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "storekeeper", "production_operator", "gate_clerk", "hr"] });
  const p = s(f, "back") ?? "/mill/machines";
  const { error } = await (await supabaseServer()).rpc("report_fault", {
    p_machine: s(f, "machine_id"), p_description: s(f, "description"), p_severity: s(f, "severity") ?? "medium",
    p_stops: f.get("stops") === "on",
  });
  if (error) back(p, "err", dbError(t, error.message));
  done(p, "Fault reported.");
}

export async function createWorkOrder(f: FormData) {
  const { t } = await ctx({ roles: [...MAINT] });
  const machine = s(f, "machine_id");
  const p = `/mill/machines/${machine}`;
  const { error } = await (await supabaseServer()).rpc("create_work_order", {
    p_machine: machine, p_kind: s(f, "kind") ?? "repair", p_description: s(f, "description"),
    p_fault: s(f, "fault_id"), p_assigned: s(f, "assigned_to"), p_due: s(f, "due_on"),
  });
  if (error) back(p, "err", dbError(t, error.message));
  done(p, "Work order created.");
}

export async function closeWorkOrder(f: FormData) {
  const { t } = await ctx({ roles: [...MAINT] });
  const p = s(f, "back") ?? "/mill/machines";
  const hours = s(f, "hours");
  const { error } = await (await supabaseServer()).rpc("close_work_order", {
    p_order: s(f, "id"), p_hours: hours ? Number(hours) : null, p_parts: toMinor(String(f.get("parts") ?? "")),
    p_note: s(f, "note"),
  });
  if (error) back(p, "err", dbError(t, error.message));
  done(p, "Work order closed.");
}

export async function setMachineDown(f: FormData) {
  const { t } = await ctx({ roles: [...MAINT] });
  const machine = s(f, "machine_id");
  const p = `/mill/machines/${machine}`;
  const down = f.get("down") === "1";
  const { error } = await (await supabaseServer()).rpc("set_machine_down", { p_machine: machine, p_down: down, p_reason: s(f, "reason") });
  if (error) back(p, "err", dbError(t, error.message));
  done(p, down ? "Machine marked as stopped." : "Machine running again.");
}
