"use server";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { requestId } from "@/lib/request";
import { toMinor } from "@/lib/money";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim() || null;
const done = (path: string, msg: string): never => { revalidatePath(path); back(path, "ok", msg); };
const STAFF = ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr", "mechanic"] as const;
const MAINT = ["owner", "storekeeper", "production_operator", "mechanic"] as const;

export async function reportIssue(f: FormData) {
  const { me, t } = await ctx({ roles: [...STAFF] });
  const { error } = await (await supabaseServer()).rpc("report_issue", {
    p_branch: me.branch.id, p_category: s(f, "category") ?? "other", p_machine: s(f, "machine_id"), p_asset: s(f, "asset"),
    p_description: s(f, "description"), p_cause: s(f, "cause"), p_severity: s(f, "severity") ?? "medium", p_stops: f.get("stops") === "on", p_request: requestId(f),
  });
  if (error) back("/service", "err", dbError(t, error.message));
  done("/service", "Fault reported. The mechanics and the owner can see it now.");
}

export async function assignFault(f: FormData) {
  const { t } = await ctx({ roles: [...MAINT] });
  const p = s(f, "back") ?? "/jobs";
  const { error } = await (await supabaseServer()).rpc("assign_fault", {
    p_fault: s(f, "fault_id"), p_assigned: s(f, "assigned"), p_due: s(f, "due"), p_note: s(f, "note"),
  });
  if (error) back(p, "err", dbError(t, error.message));
  done(p, "Job created.");
}

export async function closeJob(f: FormData) {
  const { t } = await ctx({ roles: [...MAINT] });
  const parts = s(f, "parts");
  const { error } = await (await supabaseServer()).rpc("close_work_order", {
    p_order: s(f, "order_id"), p_hours: Number(s(f, "hours") ?? "") || null, p_parts: parts ? toMinor(parts) : null, p_note: s(f, "note"),
  });
  if (error) back("/jobs", "err", dbError(t, error.message));
  done("/jobs", "Job closed.");
}

export async function recordWaste(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "storekeeper", "production_operator"] });
  const [type, item] = String(f.get("item") ?? "").split("|");
  const qty = Number(s(f, "qty") ?? "");
  if (!Number.isInteger(qty) || qty < 1 || qty > 1_000_000) back("/waste", "err", "Enter a whole number from 1 to 1,000,000.");
  const { data, error } = await (await supabaseServer()).rpc("record_waste", {
    p_branch: me.branch.id, p_item_type: type, p_item: item, p_qty: qty, p_request: requestId(f),
    p_cause: s(f, "cause"), p_grade: s(f, "grade"), p_staff_no: s(f, "staff_no"), p_note: s(f, "note"),
  });
  if (error || !data) back("/waste", "err", dbError(t, error?.message ?? ""));
  revalidatePath("/stock");
  done("/waste", "Loss recorded and taken out of stock.");
}

export async function addLog(f: FormData) {
  const { me, t } = await ctx({ roles: [...STAFF] });
  const { error } = await (await supabaseServer()).rpc("add_log", {
    p_branch: me.branches.some((x) => x.id === s(f, "branch_id")) ? s(f, "branch_id") : me.branch.id,
    p_category: s(f, "category") ?? "other", p_body: s(f, "body"), p_shift: s(f, "shift"), p_request: requestId(f),
  });
  if (error) back("/log", "err", dbError(t, error.message));
  done("/log", "Written in the logbook.");
}
