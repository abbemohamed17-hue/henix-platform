import { back } from "@/lib/flash";
import { supabaseServer } from "@/lib/supabase/server";

/** The staff number typed on a stock form must belong to someone at the branch. Stops the form otherwise. */
export async function requireStaffNo(branch: string, staffNo: string | null, path: string) {
  if (!staffNo) back(path, "err", "Type the staff number of the person who handled the stock.");
  const { data } = await (await supabaseServer()).rpc("staff_no_ok", { p_branch: branch, p_staff_no: staffNo });
  if (!data) back(path, "err", `Staff number ${staffNo} is not active at this branch.`);
  return staffNo!;
}

/** Record who handled a stock document (dispatch, batch, truck). */
export async function recordHandler(table: "dispatches" | "batches" | "shipments", id: string, staffNo: string) {
  await (await supabaseServer()).rpc("set_handler", { p_ref_table: table, p_ref_id: id, p_staff_no: staffNo });
}

export const StaffNoHint = "The person who took the bags out of the store or ran the batch.";
