"use server";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim() || null;
const FLEET = ["owner", "storekeeper", "sales_clerk"] as const;
const ANY = ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator"] as const;

export async function addVehicle(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "storekeeper"] });
  const cap = s(f, "capacity_bags");
  const { error } = await (await supabaseServer()).from("vehicles").insert({
    branch_id: me.branch.id, plate: s(f, "plate")?.toUpperCase(), name: s(f, "name"), capacity_bags: cap ? Number(cap) : null,
  });
  if (error) back("/deliveries", "err", dbError(t, error.message));
  revalidatePath("/deliveries");
  back("/deliveries", "ok", "Vehicle added.");
}

export async function planRun(f: FormData) {
  const { t } = await ctx({ roles: [...FLEET] });
  const ids = f.getAll("dispatch_id").map(String).filter(Boolean);
  const { data, error } = await (await supabaseServer()).rpc("plan_delivery_run", {
    p_vehicle: s(f, "vehicle_id"), p_driver_no: s(f, "driver_no"), p_dispatches: ids, p_date: s(f, "run_date"), p_note: s(f, "note"),
  });
  if (error) back("/deliveries", "err", dbError(t, error.message));
  revalidatePath("/deliveries");
  back(`/deliveries/${data}`, "ok", "Run planned. Press Start when the truck leaves.");
}

export async function startRun(f: FormData) {
  const { t } = await ctx({ roles: [...ANY] });
  const id = String(f.get("run_id"));
  const { error } = await (await supabaseServer()).rpc("start_delivery_run", { p_run: id });
  if (error) back(`/deliveries/${id}`, "err", dbError(t, error.message));
  revalidatePath("/deliveries");
  back(`/deliveries/${id}`, "ok", "The truck is on the way.");
}

export async function closeStop(f: FormData) {
  const { t } = await ctx({ roles: [...ANY] });
  const id = String(f.get("run_id"));
  const ok = f.get("result") !== "failed";
  const { error } = await (await supabaseServer()).rpc("close_delivery_stop", {
    p_stop: s(f, "stop_id"), p_ok: ok, p_received_by: s(f, "received_by"), p_note: s(f, "note"),
  });
  if (error) back(`/deliveries/${id}`, "err", dbError(t, error.message));
  revalidatePath("/deliveries");
  back(`/deliveries/${id}`, "ok", ok ? "Delivered and signed for." : "Marked as not delivered.");
}
