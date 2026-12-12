"use server";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { isUuid } from "@/lib/request";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

const STATUSES = ["new", "open", "done"] as const;

/** Mark one inbox row new, open (someone is on it) or done (answered). */
export async function setInboxStatus(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const id = String(f.get("item_id") ?? "");
  const status = String(f.get("status") ?? "");
  const ret = String(f.get("return") ?? "/inbox");
  const to = ret.startsWith("/inbox") ? ret : "/inbox";
  if (!isUuid(id) || !STATUSES.includes(status as (typeof STATUSES)[number])) back(to, "err", "Something went wrong.");
  const sb = await supabaseServer();
  const { error } = await sb.rpc("set_inbox_status", { p_item: id, p_status: status });
  if (error) back(to, "err", dbError(t, error.message));
  revalidatePath("/inbox");
  back(to, "ok", status === "done" ? "Marked as done." : status === "open" ? "Marked as read." : "Marked as new.");
}

/** Every unread row of this branch becomes read (open). */
export async function markAllSeen() {
  const { me, t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("mark_inbox_seen", { p_branch: me.branch.id });
  if (error) back("/inbox", "err", dbError(t, error.message));
  revalidatePath("/inbox");
  back("/inbox", "ok", `${data ?? 0} marked as read.`);
}
