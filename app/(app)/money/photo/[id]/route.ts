import { getMe } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";

// Open the receipt photo of an expense: the row is read through RLS (who may see expenses), then a 2-minute signed link.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await getMe();
  if (!me) return new Response("Forbidden", { status: 403 });
  const { id } = await params;
  const { data: e } = await (await supabaseServer()).from("expenses").select("id, branch_id, receipt_photo_path").eq("id", id).maybeSingle();
  if (!e?.receipt_photo_path) return new Response("Not found", { status: 404 });
  // the key is always <branch>/<expense id>.<ext>; anything else is refused
  if (!new RegExp(`^${e.branch_id}/${e.id}\\.(jpg|png|pdf)$`).test(e.receipt_photo_path)) return new Response("Not found", { status: 404 });
  const { data, error } = await supabaseAdmin().storage.from("expense-photos").createSignedUrl(e.receipt_photo_path, 120);
  if (error || !data) return new Response("Could not open the photo", { status: 500 });
  return Response.redirect(data.signedUrl, 302);
}
