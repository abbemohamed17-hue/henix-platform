import { getMe } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

/** Staff number field on stock forms: who took the bags out, loaded the truck or ran the batch.
 *  Prefilled with the logged-in person's own staff number; they change it when someone else did the work. */
export async function StaffNoField({ label = "Staff number of who handled it" }: { label?: string }) {
  const me = await getMe();
  let mine = "";
  if (me?.staff_id) {
    const { data } = await (await supabaseServer()).from("staff").select("staff_no").eq("id", me.staff_id).maybeSingle();
    mine = data?.staff_no ?? "";
  }
  return (
    <div className="field" style={{ maxWidth: 260 }}>
      <label>{label}</label>
      <input name="staff_no" required autoCapitalize="characters" defaultValue={mine} placeholder="e.g. EMP-0007" />
      {mine && <small className="muted">Your number is filled in. Change it if someone else did it.</small>}
    </div>
  );
}
