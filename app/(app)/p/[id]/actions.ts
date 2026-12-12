"use server";
import { redirect } from "next/navigation";
import { back } from "@/lib/flash";
import { appUrl } from "@/lib/format";
import { dbError } from "@/lib/i18n";
import { formatMinor } from "@/lib/money";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

/** Make a fresh order link and open WhatsApp with the product and the link in the message. */
export async function shareProduct(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const id = String(f.get("product_id"));
  const customer = String(f.get("customer_id") ?? "") || null;
  const sb = await supabaseServer();
  const [{ data: p }, { data: price }, { data: c }] = await Promise.all([
    sb.from("products").select("name").eq("id", id).maybeSingle(),
    sb.from("current_prices").select("price_minor, currency").eq("branch_id", me.branch.id).eq("product_id", id).maybeSingle(),
    customer ? sb.from("customers").select("name, phone").eq("id", customer).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const { data: token, error } = await sb.rpc("create_order_link", { p_branch: me.branch.id, p_customer: customer, p_days: 7 });
  if (error || !p) back(`/p/${id}`, "err", dbError(t, error?.message ?? "not found"));
  const priceText = price ? ` ${formatMinor(price.price_minor, price.currency)} per bag.` : "";
  const text = `Henix ${me.branch.name}: ${p!.name} is available.${priceText} Order here: ${appUrl()}/o/${token}`;
  redirect(`/p/${id}?share=${encodeURIComponent(text)}&to=${encodeURIComponent(c?.phone ?? "")}`);
}
