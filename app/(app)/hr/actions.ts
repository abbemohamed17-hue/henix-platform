"use server";
import { requestId } from "@/lib/request";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { toMinor } from "@/lib/money";
import { ctx } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim() || null;
const path = (f: FormData, def: string) => s(f, "back") ?? def;
const done = (p: string, msg: string): never => { revalidatePath(p); back(p, "ok", msg); };
const HR = ["owner", "hr"] as const;
const STAFF = ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr", "mechanic"] as const;

// ---- every staff member (own record) and HR (anyone in the branch)
export async function requestLeave(f: FormData) {
  const { t } = await ctx({ roles: [...STAFF] });
  const p = path(f, "/me");
  const sb = await supabaseServer();
  const { error } = await sb.rpc("request_leave", {
    p_type: s(f, "leave_type_id"), p_from: s(f, "from"), p_to: s(f, "to") ?? s(f, "from"),
    p_reason: s(f, "reason"), p_staff: s(f, "staff_id"),
  });
  if (error) back(p, "err", dbError(t, error.message));
  done(p, "Leave request sent.");
}

export async function cancelLeave(f: FormData) {
  const { t } = await ctx({ roles: [...STAFF] });
  const p = path(f, "/me");
  const { error } = await (await supabaseServer()).rpc("cancel_leave", { p_request: s(f, "id") });
  if (error) back(p, "err", dbError(t, error.message));
  done(p, "Leave request cancelled.");
}

export async function checkIn(f: FormData) {
  const { t } = await ctx({ roles: [...STAFF] });
  const p = path(f, "/me");
  const { error } = await (await supabaseServer()).rpc("check_in", {
    p_staff: s(f, "staff_id"), p_status: s(f, "status") ?? "present", p_note: s(f, "note"),
  });
  if (error) back(p, "err", dbError(t, error.message));
  done(p, "Checked in.");
}

export async function checkOut(f: FormData) {
  const { t } = await ctx({ roles: [...STAFF] });
  const p = path(f, "/me");
  const { error } = await (await supabaseServer()).rpc("check_out", { p_staff: s(f, "staff_id") });
  if (error) back(p, "err", dbError(t, error.message));
  done(p, "Checked out.");
}

// ---- HR only
export async function decideLeave(f: FormData) {
  const { t } = await ctx({ roles: [...HR] });
  const p = path(f, "/hr");
  const approve = f.get("approve") === "1";
  const { error } = await (await supabaseServer()).rpc("decide_leave", { p_request: s(f, "id"), p_approve: approve, p_note: s(f, "note") });
  if (error) back(p, "err", dbError(t, error.message));
  done(p, approve ? "Leave approved." : "Leave declined.");
}

export async function addLeaveType(f: FormData) {
  const { me, t } = await ctx({ roles: [...HR] });
  const name = s(f, "name");
  if (!name) back("/hr", "err", "Type a name for the leave type.");
  const { error } = await (await supabaseServer()).from("leave_types").insert({
    branch_id: me.branch.id, name, days_per_year: Number(s(f, "days") ?? 0), is_paid: f.get("is_paid") === "on",
  });
  if (error) back("/hr", "err", dbError(t, error.message));
  done("/hr", `${name} added.`);
}

export async function addShift(f: FormData) {
  const { t } = await ctx({ roles: [...HR] });
  const p = path(f, "/hr/shifts");
  const staff = f.getAll("staff_id").map(String).filter(Boolean);
  if (!staff.length) back(p, "err", "Pick at least one person.");
  const from = s(f, "date"), days = Number(s(f, "days") ?? 1);
  if (!from) back(p, "err", "Pick a date.");
  if (!Number.isInteger(days) || days < 1 || days > 14) back(p, "err", "Days must be a whole number from 1 to 14.");
  const starts = s(f, "starts_at"), ends = s(f, "ends_at");
  if (!starts || !ends) back(p, "err", "Type the start and end time.");
  if (ends! <= starts!) back(p, "err", "The shift must end after it starts.");
  const rows = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(from + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + i);
    if (d.getUTCDay() === 5 && f.get("skip_friday") === "on") continue;
    for (const id of staff) rows.push({ staff_id: id, date: d.toISOString().slice(0, 10), starts_at: starts, ends_at: ends, note: s(f, "note") });
  }
  if (!rows.length) back(p, "err", "No working day in that range, nothing added.");
  const { error } = await (await supabaseServer()).from("shifts").insert(rows);
  if (error) back(p, "err", dbError(t, error.message));
  done(p, `${rows.length} shifts added.`);
}

export async function removeShift(f: FormData) {
  const { t } = await ctx({ roles: [...HR] });
  const p = path(f, "/hr/shifts");
  const { error } = await (await supabaseServer()).from("shifts").delete().eq("id", s(f, "id"));
  if (error) back(p, "err", dbError(t, error.message));
  done(p, "Shift removed.");
}

export async function setSalary(f: FormData) {
  const { t } = await ctx({ roles: [...HR] });
  const staff = s(f, "staff_id");
  const p = `/hr/staff/${staff}`;
  const amount = toMinor(String(f.get("amount") ?? ""));
  if (amount === null) back(p, "err", "Type the agreed salary.");
  const sb = await supabaseServer();
  // the salary belongs to the staff member's branch and uses that branch's currency, not the viewer's
  const { data: st } = await sb.from("staff").select("branch_id").eq("id", staff ?? "").maybeSingle();
  if (!st) back(p, "err", "Staff member not found.");
  const { data: br } = await sb.from("branches").select("currency").eq("id", st!.branch_id).maybeSingle();
  if (!br) back(p, "err", "Branch not found.");
  const { error } = await sb.from("salaries").insert({
    branch_id: st!.branch_id, staff_id: staff, amount_minor: amount, currency: br!.currency,
    period: s(f, "period") ?? "month", valid_from: s(f, "valid_from") ?? undefined,
  });
  if (error) back(p, "err", dbError(t, error.message));
  done(p, "Salary saved.");
}

export async function recordPay(f: FormData) {
  const { t } = await ctx({ roles: [...HR] });
  const p = path(f, "/hr/pay");
  const gross = toMinor(String(f.get("gross") ?? ""));
  const ded = toMinor(String(f.get("deductions") ?? "0")) ?? 0;
  if (gross === null) back(p, "err", "Type the gross pay.");
  const { error } = await (await supabaseServer()).rpc("record_salary_payment", {
    p_staff: s(f, "staff_id"), p_from: s(f, "from"), p_to: s(f, "to"), p_gross: gross, p_deductions: ded,
    p_method: s(f, "method") ?? "cash", p_paid_on: s(f, "paid_on"), p_note: s(f, "note"), p_request: requestId(f),
  });
  if (error) back(p, "err", dbError(t, error.message));
  done(p, "Pay recorded.");
}

/** Upload a contract, ID copy or certificate. The row goes through RLS first; the file then goes to the private bucket. */
export async function uploadDoc(f: FormData) {
  const { t } = await ctx({ roles: [...HR] });
  const staff = s(f, "staff_id");
  const p = `/hr/staff/${staff}`;
  const file = f.get("file");
  if (!(file instanceof File) || file.size === 0) back(p, "err", "Choose a file.");
  const fl = file as File;
  if (fl.size > 4 * 1024 * 1024) back(p, "err", "The file is larger than 4 MB.");
  const ext = (fl.name.split(".").pop() ?? "").toLowerCase();
  const TYPES: Record<string, string> = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" };
  if (!TYPES[ext]) back(p, "err", "Upload a PDF, JPG or PNG file.");
  const head = new Uint8Array(await fl.slice(0, 8).arrayBuffer());
  const starts = (...b: number[]) => b.every((x, i) => head[i] === x);
  const okMagic = ext === "pdf" ? starts(0x25, 0x50, 0x44, 0x46) : ext === "png" ? starts(0x89, 0x50, 0x4e, 0x47) : starts(0xff, 0xd8, 0xff);
  if (!okMagic) back(p, "err", "The file content does not match a PDF, JPG or PNG file.");
  const sb = await supabaseServer();
  const { data: row, error } = await sb.from("staff_documents").insert({
    staff_id: staff, kind: s(f, "kind") ?? "other", title: s(f, "title") ?? fl.name, valid_until: s(f, "valid_until"),
  }).select("id, branch_id").single();
  if (error) back(p, "err", dbError(t, error.message));
  const key = `${row!.branch_id}/${staff}/${row!.id}.${ext}`;
  const admin = supabaseAdmin();
  const up = await admin.storage.from("staff-docs").upload(key, fl, { contentType: TYPES[ext], upsert: false });
  if (up.error) {
    await sb.from("staff_documents").delete().eq("id", row!.id);
    back(p, "err", "The file could not be stored. Try again.");
  }
  const { error: pe } = await sb.from("staff_documents").update({ storage_path: key }).eq("id", row!.id);
  if (pe) {
    // do not leave a file nobody can open: remove it and the empty row, then say what happened
    await admin.storage.from("staff-docs").remove([key]);
    await sb.from("staff_documents").delete().eq("id", row!.id);
    back(p, "err", dbError(t, pe.message));
  }
  done(p, "Document saved.");
}
