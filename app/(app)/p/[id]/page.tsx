import { WaSend } from "@/components/WaSend";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ProductArt } from "@/components/ProductArt";
import { Flash, Money, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { pname } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { shareProduct } from "./actions";

/** One product: photo, price, stock, and what staff can do with it. */
export default async function ProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "sales_clerk", "storekeeper"] });
  const { id } = await params;
  const sb = await supabaseServer();
  const [{ data: s }, { data: price }, { data: customers }, { data: sold }] = await Promise.all([
    sb.from("stock_available").select("*").eq("branch_id", c.me.branch.id).eq("product_id", id).maybeSingle(),
    sb.from("current_prices").select("*").eq("branch_id", c.me.branch.id).eq("product_id", id).maybeSingle(),
    sb.from("customers").select("id, name").eq("branch_id", c.me.branch.id).eq("is_walk_in", false).eq("is_active", true).order("name"),
    sb.from("sales_by_product").select("bags").eq("branch_id", c.me.branch.id).eq("product_id", id),
  ]);
  if (!s) notFound();
  const sp = await searchParams;
  const share = typeof sp.share === "string" ? sp.share : null;
  const to = typeof sp.to === "string" ? sp.to : "";
  const seller = c.me.role !== "storekeeper";
  const n = Number(s.available_bags);
  return (
    <Shell ctx={c} title={pname(s, c.locale)} back="/">
      <Flash sp={sp} />
      <div className="card" style={{ textAlign: "center" }}>
        <ProductArt name={s.name} kg={s.bag_size_kg} size={200} />
        <h1 style={{ margin: "8px 0 0" }}>{pname(s, c.locale)}</h1>
        <div className="muted">{Number(s.bag_size_kg)} kg bag</div>
        {price && <div style={{ fontSize: "1.8rem", fontWeight: 800, color: "var(--green)" }}><Money minor={price.price_minor} currency={price.currency} /></div>}
        <span className={n <= 0 || s.is_low ? "badge warn" : "badge ok"}>{n <= 0 ? c.t("home.out") : c.t("home.in_stock", { n })}</span>
        <div className="muted small" style={{ marginTop: 6 }}>
          {Number(s.reserved_bags) > 0 && <>{s.reserved_bags} bags reserved for orders · </>}
          {(sold ?? []).reduce((a, r) => a + Number(r.bags), 0)} bags sold so far
        </div>
      </div>
      {seller && (
        <div className="card">
          <h2>Share on WhatsApp</h2>
          <p className="muted small">Sends the product and a private order link. The customer picks bags, sends the order, and it lands in Orders for you to confirm.</p>
          {share && (
            <div className="notice ok" style={{ marginBottom: 12 }}>
              <p style={{ marginTop: 0, wordBreak: "break-word" }}>{share}</p>
              <WaSend phone={to} text={share} />
            </div>
          )}
          <form action={shareProduct}>
            <input type="hidden" name="product_id" value={id} />
            <div className="field"><label>Customer (optional)</label>
              <select name="customer_id" defaultValue="">
                <option value="">Anyone: I choose the chat in WhatsApp</option>
                {(customers ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </div>
            <button className="btn wa block" type="submit">{share ? "Make a new link" : "Make order link"}</button>
          </form>
          <div className="row" style={{ marginTop: 10 }}>
            <Link className="btn secondary" href="/counter">Sell at the counter</Link>
            <Link className="btn secondary" href="/orders/new">New order</Link>
          </div>
        </div>
      )}
      <div className="row"><Link className="btn small secondary" href="/stock">Stock and lots</Link></div>
    </Shell>
  );
}
