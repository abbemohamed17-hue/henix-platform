import { getMe } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";

// Open the delivery photo of a stop: the stop is read through RLS (who may see deliveries), then a 2-minute signed link.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await getMe();
  if (!me) return new Response("Forbidden", { status: 403 });
  const { id } = await params;
  const { data: s } = await (await supabaseServer()).from("delivery_stops").select("id, branch_id, run_id, photo_path").eq("id", id).maybeSingle();
  if (!s?.photo_path) return new Response("Not found", { status: 404 });
  // the key is always <branch>/<run>/<stop>.<jpg|png>; anything else is refused
  if (s.photo_path !== `${s.branch_id}/${s.run_id}/${s.id}.jpg` && s.photo_path !== `${s.branch_id}/${s.run_id}/${s.id}.png`) return new Response("Not found", { status: 404 });
  const { data, error } = await supabaseAdmin().storage.from("delivery-photos").createSignedUrl(s.photo_path, 120);
  if (error || !data) return new Response("Could not open the photo", { status: 500 });
  return Response.redirect(data.signedUrl, 302);
}
