"use server";
import { redirect } from "next/navigation";
import { clientIp } from "@/lib/ip";
import { requestId } from "@/lib/request";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { publicError } from "@/lib/public-errors";
import { publicBrand } from "@/lib/company-server";

// Order from the customer's own page. The database ties it to that customer and checks prices.
export async function customerOrder(f: FormData) {
  const token = String(f.get("token") ?? "");
  const back = (msg: string): never => redirect(`/c/${token}?err=${encodeURIComponent(msg)}#order`);
  const admin = supabaseAdmin();
  const ip = await clientIp();
  const [{ data: okIp }, { data: okToken }] = await Promise.all([
    admin.rpc("rate_limit_hit", { p_key: `cust-order:${ip}`, p_max: 8, p_window_seconds: 600 }),
    // per page link too, so "Order again" cannot be tapped into many orders from many phones
    admin.rpc("rate_limit_hit", { p_key: `cust-order-token:${token.slice(0, 64)}`, p_max: 8, p_window_seconds: 600 }),
  ]);
  if (!okIp || !okToken) back("Too many orders from this phone. Please wait a few minutes or message us on WhatsApp.");
  const lines = f.getAll("product_id").map(String)
    .map((p) => ({ product_id: p, bags: Math.floor(Number(f.get(`bags_${p}`) ?? 0)) }))
    .filter((l) => Number.isFinite(l.bags) && l.bags > 0 && l.bags <= 5000);
  if (!lines.length) back("Write how many bags you want.");
  const how = f.get("how") === "pickup" ? "Pickup at the Henix store" : "Delivery";
  const note = String(f.get("note") ?? "").trim();
  const { data: link, error } = await admin.rpc("public_customer_order", {
    p_token: token, p_lines: lines, p_details: [how, note].filter(Boolean).join(" · ").slice(0, 1000),
    p_request: requestId(f),
  });
  if (error || !link) back(publicError(error?.message));
  const H = (await publicBrand("customer", token)).short_name;
  redirect(`/o/${link}?ok=${encodeURIComponent(`Thank you! Your order is sent. ${H} will confirm it on WhatsApp.`)}`);
}

// A complaint about a delivery the customer received. The database checks the lot is theirs and
// allows at most 5 a day per customer; this caps it per phone (IP) as well.
export async function customerComplaint(f: FormData) {
  const token = String(f.get("token") ?? "");
  const back = (kind: "err" | "ok", msg: string): never => redirect(`/c/${token}?${kind}=${encodeURIComponent(msg)}#complaint`);
  const admin = supabaseAdmin();
  const { data: ok } = await admin.rpc("rate_limit_hit", { p_key: `cust-complaint:${await clientIp()}`, p_max: 5, p_window_seconds: 3600 });
  if (!ok) back("err", "Too many messages from this phone. Please wait or message us on WhatsApp.");
  const note = String(f.get("note") ?? "").trim().slice(0, 1000);
  if (note.length < 3) back("err", "Write what is wrong.");
  const { error } = await admin.rpc("public_customer_complaint", {
    p_token: token, p_lot: String(f.get("lot_id") ?? "") || null, p_kind: String(f.get("kind") ?? ""), p_note: note,
  });
  if (error) back("err", publicError(error.message));
  back("ok", `Thank you. ${(await publicBrand("customer", token)).short_name} has your complaint and will contact you.`);
}
