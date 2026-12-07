import { buildTemplate } from "@/lib/import/loading-sheet";
import { getMe } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

export async function GET(req: Request) {
  const sample = new URL(req.url).searchParams.get("sample") === "1";
  if (!(await getMe())) return new Response("Unauthorized", { status: 401 });
  const sb = await supabaseServer();
  const { data } = await sb.from("products").select("import_name, bag_size_kg").eq("is_active", true).order("import_name");
  const buf = await buildTemplate(data ?? [], sample);
  return new Response(new Uint8Array(buf), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${sample ? "henix-loading-sheet-sample.xlsx" : "henix-loading-sheet-template.xlsx"}"`,
    },
  });
}
