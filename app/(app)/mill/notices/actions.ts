"use server";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

const BOARD = ["owner", "storekeeper", "production_operator", "hr", "mechanic"] as const;
const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim() || null;
const done = (msg: string, hash = ""): never => {
  revalidatePath("/mill/notices");
  revalidatePath("/");
  back(`/mill/notices${hash}`, "ok", msg);
};

export async function postMessage(f: FormData) {
  const { me, t } = await ctx({ roles: [...BOARD] });
  const days = Math.min(Math.max(Number(s(f, "days") ?? 7) || 7, 1), 366);
  const from = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(new Date());
  const to = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(new Date(Date.now() + (days - 1) * 864e5));
  const { error } = await (await supabaseServer()).from("site_messages").insert({
    branch_id: me.branch.id, title: s(f, "title"), body: s(f, "body"), level: s(f, "level") ?? "info", valid_from: from, valid_to: to,
  });
  if (error) back("/mill/notices", "err", dbError(t, error.message));
  done("Message posted. Everyone sees it on the home page and the morning board.");
}

export async function endMessage(f: FormData) {
  const { t } = await ctx({ roles: [...BOARD] });
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(new Date());
  const yesterday = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(new Date(Date.now() - 864e5));
  const sb = await supabaseServer();
  // ends today; a message that only started today is closed by moving both dates back
  const { data: m } = await sb.from("site_messages").select("valid_from").eq("id", s(f, "id")).maybeSingle();
  const patch = m && m.valid_from >= today ? { valid_from: yesterday, valid_to: yesterday } : { valid_to: yesterday };
  const { error } = await sb.from("site_messages").update(patch).eq("id", s(f, "id"));
  if (error) back("/mill/notices", "err", dbError(t, error.message));
  done("Message taken down.");
}

export async function startLockout(f: FormData) {
  const { me, t } = await ctx({ roles: [...BOARD] });
  const hours = Number(s(f, "hours") ?? 0);
  const { error } = await (await supabaseServer()).rpc("start_lockout", {
    p_branch: me.branch.id, p_area: s(f, "area"), p_machine: s(f, "machine_id"), p_reason: s(f, "reason"),
    p_risk: s(f, "risk") ?? "medium", p_expected_end: hours > 0 ? new Date(Date.now() + hours * 3600e3).toISOString() : null,
    p_staff_no: s(f, "staff_no"),
  });
  if (error) back("/mill/notices#lock", "err", dbError(t, error.message));
  done("Area locked. It shows on every screen until the lock is removed.", "#lock");
}

export async function endLockout(f: FormData) {
  const { t } = await ctx({ roles: [...BOARD] });
  const { error } = await (await supabaseServer()).rpc("end_lockout", { p_id: s(f, "id"), p_staff_no: s(f, "staff_no") });
  if (error) back("/mill/notices#lock", "err", dbError(t, error.message));
  done("Lock removed. The area is open again.", "#lock");
}
