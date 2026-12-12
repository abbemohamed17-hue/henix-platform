import Link from "next/link";
import { Money } from "@/components/Shell";
import { ProductArt } from "@/components/ProductArt";
import { pname } from "@/lib/format";
import type { Ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

/** Product cards with picture, name, price and stock for the current branch. */
export async function ProductShowcase({ c }: { c: Ctx }) {
  const sb = await supabaseServer();
  const [{ data: stock }, { data: prices }] = await Promise.all([
    sb.from("stock_available").select("*").eq("branch_id", c.me.branch.id).order("name"),
    sb.from("current_prices").select("*").eq("branch_id", c.me.branch.id),
  ]);
  if (!stock?.length) return null;
  return (
    <div className="card">
      <h2 style={{ marginBottom: 2 }}>{c.t("home.products")}</h2>
      <p className="muted small" style={{ marginTop: 0 }}>{c.t("home.products_hint")}</p>
      <div className="products">
        {stock.map((s) => {
          const price = prices?.find((p) => p.product_id === s.product_id);
          const n = Number(s.available_bags);
          return (
            <Link className="product" key={s.product_id} href={`/p/${s.product_id}`}>
              <ProductArt name={s.name} kg={s.bag_size_kg} size={84} />
              <div className="pn">{pname(s, c.locale)}</div>
              {price && <div className="pp"><Money minor={price.price_minor} currency={price.currency} /></div>}
              <span className={n <= 0 || s.is_low ? "badge warn" : "badge ok"}>
                {n <= 0 ? c.t("home.out") : c.t("home.in_stock", { n })}
              </span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
