"use server";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { parseLabValue } from "@/lib/lab";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

// Only return to a page of this app.
const path = (f: FormData, fallback: string) => {
  const p = String(f.get("back") ?? "");
  return /^\/[a-z0-9/_-]*$/i.test(p) ? p : fallback;
};

export async function recordLab(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "storekeeper", "production_operator", "gate_clerk"] });
  const to = path(f, "/quality");
  const v = {
    p_protein: parseLabValue(f.get("protein")), p_moisture: parseLabValue(f.get("moisture")),
    p_aflatoxin: parseLabValue(f.get("aflatoxin"), 10000), p_fat: parseLabValue(f.get("fat")),
    p_fibre: parseLabValue(f.get("fibre")), p_ash: parseLabValue(f.get("ash")),
  };
  if (Object.values(v).some((x) => Number.isNaN(x))) back(to, "err", "A lab value is not a number in range. Use numbers like 12.5.");
  if (Object.values(v).every((x) => x === null)) back(to, "err", "Type at least one lab value.");
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("record_lab_result", {
    p_lot: String(f.get("lot_id") ?? "") || null, p_delivery: String(f.get("delivery_id") ?? "") || null,
    p_tested_on: String(f.get("tested_on") ?? "") || null, p_lab: String(f.get("lab") ?? "").slice(0, 120),
    ...v, p_note: String(f.get("note") ?? "").slice(0, 500),
  });
  if (error) back(to, "err", dbError(t, error.message));
  revalidatePath(to);
  const r = data as { passed: boolean; failures: string[] };
  if (r.passed) back(to, "ok", "Lab result saved. Within the limits.");
  back(to, "err", `Lab result saved. Outside the limits: ${r.failures.join("; ")}. It is now ON HOLD and cannot be sold or used until released.`);
}

export async function decideHold(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "storekeeper"] });
  const to = path(f, "/quality");
  const sb = await supabaseServer();
  const decision = f.get("decision") === "reject" ? "reject" : "release";
  const { error } = await sb.rpc("decide_hold", { p_hold: String(f.get("hold_id")), p_decision: decision, p_reason: String(f.get("reason") ?? "") });
  if (error) back(to, "err", dbError(t, error.message));
  revalidatePath(to);
  back(to, "ok", decision === "release" ? "Released. It can be sold again." : "Rejected. It will never be sold.");
}

export async function placeHold(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "storekeeper"] });
  const to = path(f, "/quality");
  const sb = await supabaseServer();
  const { error } = await sb.rpc("place_hold", {
    p_lot: String(f.get("lot_id") ?? "") || null, p_delivery: String(f.get("delivery_id") ?? "") || null,
    p_reason: String(f.get("reason") ?? ""),
  });
  if (error) back(to, "err", dbError(t, error.message));
  revalidatePath(to);
  back(to, "ok", "Put on hold. It cannot be sold until released.");
}

export async function setLimits(f: FormData) {
  const { t } = await ctx({ roles: ["owner"] });
  const to = "/quality?tab=limits";
  const m = parseLabValue(f.get("max_moisture")), a = parseLabValue(f.get("max_aflatoxin"), 10000), p = parseLabValue(f.get("min_protein"));
  if ([m, a, p].some((x) => Number.isNaN(x))) back(to, "err", "A limit is not a number in range.");
  const sb = await supabaseServer();
  const { error } = await sb.rpc("set_quality_limits", {
    p_kind: f.get("kind") === "material" ? "material" : "product", p_id: String(f.get("id")),
    p_max_moisture: m, p_max_aflatoxin: a, p_min_protein: p,
  });
  if (error) back(to, "err", dbError(t, error.message));
  revalidatePath("/quality");
  back(to, "ok", t("common.saved"));
}
