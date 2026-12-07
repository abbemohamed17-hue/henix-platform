"use server";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { STARTER_ROUTINES } from "@/lib/routines";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim() || null;
const STAFF = ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr", "mechanic"] as const;
const MANAGE = ["owner", "storekeeper", "hr"] as const;
const done = (msg: string, dept?: string | null): never => {
  revalidatePath("/routines");
  back(dept ? `/routines?dept=${dept}` : "/routines", "ok", msg);
};

export async function tickRoutine(f: FormData) {
  const { t } = await ctx({ roles: [...STAFF] });
  const problem = f.get("problem") === "on";
  const { error } = await (await supabaseServer()).rpc("tick_routine", {
    p_task: s(f, "task_id"), p_staff_no: s(f, "staff_no"), p_note: s(f, "note"), p_problem: problem,
  });
  if (error) back("/routines", "err", dbError(t, error.message));
  done(problem ? "Done, and the problem is written in the logbook." : "Done.", s(f, "dept"));
}

export async function addRoutine(f: FormData) {
  const { me, t } = await ctx({ roles: [...MANAGE] });
  const { error } = await (await supabaseServer()).from("routine_tasks").insert({
    branch_id: me.branch.id, department: s(f, "department"), title: s(f, "title"), shift: s(f, "shift"),
  });
  if (error) back("/routines", "err", dbError(t, error.message));
  done("Routine added.", s(f, "department"));
}

export async function stopRoutine(f: FormData) {
  const { t } = await ctx({ roles: [...MANAGE] });
  const { error } = await (await supabaseServer()).from("routine_tasks").update({ is_active: false }).eq("id", s(f, "task_id"));
  if (error) back("/routines", "err", dbError(t, error.message));
  done("Routine removed from the daily list.");
}

/** One tap: the usual daily checks of a feed mill or a sales shop. Each one can be removed later. */
export async function addStarterRoutines() {
  const { me, t } = await ctx({ roles: [...MANAGE] });
  const rows = STARTER_ROUTINES[me.branch.kind === "mill" ? "mill" : "sales"].map(([department, title, shift], i) => ({
    branch_id: me.branch.id, department, title, shift, sort: i,
  }));
  const { error } = await (await supabaseServer()).from("routine_tasks").insert(rows);
  if (error) back("/routines", "err", dbError(t, error.message));
  done(`${rows.length} routines added. Remove the ones you do not need.`);
}
