"use server";
import { clientIp } from "@/lib/ip";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { publicError } from "@/lib/public-errors";
import { isUuid } from "@/lib/request";

export type ShopState = { error?: string; redirectTo?: string };

// A customer's basket from the public web shop. Runs on the server with the service key;
// the database function checks the shop, the basket, prices and stock rules.
export async function placeShopOrder(_prev: ShopState, f: FormData): Promise<ShopState> {
  if (String(f.get("website") ?? "") !== "") return { error: "Something went wrong. Please try again." }; // bots fill hidden fields
  const code = String(f.get("code") ?? "");
  const admin = supabaseAdmin();
  const ip = await clientIp();
  const { data: ok } = await admin.rpc("rate_limit_hit", { p_key: `shop-ip:${ip}`, p_max: 5, p_window_seconds: 600 });
  if (!ok) return { error: "Too many orders from this phone. Please wait a few minutes or message us on WhatsApp." };

  let lines: { product_id: string; bags: number }[] = [];
  try {
    lines = (JSON.parse(String(f.get("basket") ?? "[]")) as { id: string; qty: number }[])
      .map((l) => ({ product_id: String(l.id), bags: Math.floor(Number(l.qty)) }))
      .filter((l) => isUuid(l.product_id) && l.bags > 0 && l.bags <= 5000).slice(0, 30);
  } catch { /* empty basket */ }
  if (!lines.length) return { error: "Your basket is empty." };

  const name = String(f.get("name") ?? "").trim().slice(0, 120);
  const phone = String(f.get("phone") ?? "").trim().slice(0, 40);
  if (!name || !phone) return { error: "Please write your name and phone number." };
  const how = f.get("how") === "pickup" ? "Pickup at the Henix store" : "Delivery";
  const parts = [
    how,
    f.get("how") !== "pickup" && String(f.get("address") ?? "").trim() ? `Address: ${String(f.get("address")).trim()}` : "",
    String(f.get("receiver") ?? "").trim() ? `Receiver: ${String(f.get("receiver")).trim()}` : "",
    String(f.get("receiver_phone") ?? "").trim() ? `Receiver phone: ${String(f.get("receiver_phone")).trim()}` : "",
    String(f.get("note") ?? "").trim() ? `Note: ${String(f.get("note")).trim()}` : "",
  ].filter(Boolean);

  const { data: token, error } = await admin.rpc("public_shop_order", {
    p_code: code.slice(0, 10), p_ref: String(f.get("ref") ?? "").slice(0, 20), p_name: name, p_phone: phone,
    p_lines: lines, p_details: parts.join(" · ").slice(0, 1000),
  });
  if (error || !token) return { error: publicError(error?.message) };
  // the page clears the saved basket, then opens the order page
  return { redirectTo: `/o/${token}?ok=${encodeURIComponent("Thank you! Your order is sent. Henix will call or WhatsApp you to confirm.")}` };
}
