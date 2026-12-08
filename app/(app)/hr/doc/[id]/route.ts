import { getMe } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";

// Open a staff document: the row is read through RLS (owner/HR only), then a 2-minute signed link is made.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await getMe();
  if (!me || !(me.role === "owner" || me.role === "hr")) return new Response("Forbidden", { status: 403 });
  const { id } = await params;
  const { data: d } = await (await supabaseServer()).from("staff_documents").select("id, branch_id, staff_id, storage_path").eq("id", id).maybeSingle();
  if (!d?.storage_path) return new Response("Not found", { status: 404 });
  // the key is always <branch>/<staff>/<document id>.<ext>; anything else is refused
  const expected = `${d.branch_id}/${d.staff_id}/${d.id}.`;
  if (!d.storage_path.startsWith(expected) || d.storage_path.includes("..")) return new Response("Not found", { status: 404 });
  const { data, error } = await supabaseAdmin().storage.from("staff-docs").createSignedUrl(d.storage_path, 120);
  if (error || !data) return new Response("Could not open the file", { status: 500 });
  return Response.redirect(data.signedUrl, 302);
}
