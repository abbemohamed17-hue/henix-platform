import { buildTemplate } from "@/lib/import/loading-sheet";
import { getMe } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const sample = sp.get("sample") === "1";
  const me = await getMe();
  if (!me) return new Response("Unauthorized", { status: 401 });
  const opening = sp.get("opening") === "1";
  const sb = await supabaseServer();
  const { data } = await sb.from("products").select("import_name, bag_size_kg").eq("is_active", true).order("import_name");
  const buf = await buildTemplate(data ?? [], sample, opening ? { currency: me.branch.currency } : undefined);
  return new Response(new Uint8Array(buf), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${opening ? `henix-opening-stock-${me.branch.code}.xlsx` : sample ? "henix-loading-sheet-sample.xlsx" : "henix-loading-sheet-template.xlsx"}"`,
    },
  });
}
