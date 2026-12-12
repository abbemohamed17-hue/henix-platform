"use server";
import { cookies } from "next/headers";
import { supabaseServer } from "@/lib/supabase/server";

type Kind = "login" | "branch_switch" | "share";

/** Writes one activity row to audit_log. Never throws: logging must not block the user. */
export async function logActivity(kind: Kind, detail: Record<string, string> = {}, branchId?: string | null) {
  try {
    const sb = await supabaseServer();
    const branch = branchId ?? (await cookies()).get("branch")?.value ?? null;
    const clean = Object.fromEntries(Object.entries(detail).map(([k, v]) => [k.slice(0, 40), String(v).slice(0, 300)]));
    await sb.rpc("log_activity", { p_kind: kind, p_branch: branch && /^[0-9a-f-]{36}$/i.test(branch) ? branch : null, p_detail: clean });
  } catch {
    // ignore
  }
}

/** Called from share buttons in the browser. */
export async function logShare(what: string, page: string) {
  await logActivity("share", { what, page });
}
