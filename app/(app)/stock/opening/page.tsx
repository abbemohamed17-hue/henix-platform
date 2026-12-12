import { RequestKey } from "@/components/RequestKey";
import { Flash, Shell } from "@/components/Shell";
import { SubmitButton } from "@/components/SubmitButton";
import type { SP } from "@/lib/flash";
import { pname } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { createStockReceipt } from "./actions";

// Type how many bags of each product are in the store. Becomes one receipt to check and post.
export default async function OpeningStockPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper"] });
  const { me } = c;
  const sb = await supabaseServer();
  const [{ data: products }, { data: settings }, { data: stock }] = await Promise.all([
    sb.from("products").select("id, name, name_so").eq("is_active", true).order("name"),
    sb.from("product_branch_settings").select("product_id, is_sold_here").eq("branch_id", me.branch.id),
    sb.from("stock_by_product").select("product_id, bags").eq("branch_id", me.branch.id),
  ]);
  const hidden = new Set((settings ?? []).filter((s) => s.is_sold_here === false).map((s) => s.product_id));
  const list = (products ?? []).filter((p) => !hidden.has(p.id));
  const now = new Map((stock ?? []).map((s) => [s.product_id, Number(s.bags)]));
  return (
    <Shell ctx={c} title="Add stock in the store" back="/stock">
      <Flash sp={await searchParams} />
      <p className="muted">Type how many bags of each product are in the store <b>on top of</b> what the system already shows. Leave a product empty if nothing is added. You check the list and press Post on the next screen.</p>
      <form action={createStockReceipt} className="card">
        <RequestKey />
        <div className="table-wrap">
          <table>
            <thead><tr><th>Product</th><th className="right">In the system now</th><th className="right">Bags to add</th></tr></thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id}>
                  <td>{pname(p, c.locale)}</td>
                  <td className="right">{now.get(p.id) ?? 0}</td>
                  <td className="right"><input name={`bags_${p.id}`} inputMode="numeric" pattern="[0-9]*" style={{ width: 90, textAlign: "right" }} aria-label={`Bags of ${p.name}`} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <SubmitButton className="btn accent">Next: check and post</SubmitButton>
      </form>
    </Shell>
  );
}
