import type { Attention } from "@/components/Modules";
import type { Ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

/** Faults, jobs and the logbook for the "Needs attention" list. */
export async function opsAttention(c: Ctx): Promise<Attention[]> {
  const { me } = c;
  if (me.role === "accountant") return [];
  const sb = await supabaseServer();
  const since = new Date(Date.now() - 864e5).toISOString();
  const [{ count: faults }, { count: jobs }, { count: logs }] = await Promise.all([
    sb.from("fault_reports").select("id", { count: "exact", head: true }).eq("branch_id", me.branch.id).eq("status", "open"),
    me.role === "mechanic" && me.staff_id
      ? sb.from("work_orders").select("id", { count: "exact", head: true }).eq("branch_id", me.branch.id).eq("status", "open").eq("assigned_to", me.staff_id)
      : Promise.resolve({ count: 0 }),
    sb.from("log_entries").select("id", { count: "exact", head: true }).eq("branch_id", me.branch.id).gte("written_at", since),
  ]);
  const out: Attention[] = [];
  const plans = ["owner", "storekeeper", "production_operator", "mechanic"].includes(me.role);
  if (jobs) out.push({ tag: `${jobs} mine`, title: `${jobs} job${jobs > 1 ? "s" : ""} given to you`, href: "/jobs", action: "Open jobs", tone: "bad" });
  if (faults && plans) out.push({ tag: `${faults} faults`, title: `${faults} fault${faults > 1 ? "s" : ""} reported, not given to anyone`, href: "/jobs", action: "Assign" });
  if (logs && ["owner", "storekeeper", "production_operator", "hr"].includes(me.role))
    out.push({ tag: "Logbook", title: `${logs} logbook entr${logs > 1 ? "ies" : "y"} in the last 24 hours`, href: "/log?days=1", action: "Read" });
  return out;
}
