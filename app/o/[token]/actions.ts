"use server";
import { clientIp } from "@/lib/ip";
import { redirect } from "next/navigation";
import { back } from "@/lib/flash";
import { publicError } from "@/lib/public-errors";
import { toBags } from "@/lib/money";
import { getT } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase/admin";

// The customer's order from the private link. Runs on the server with the service key;
// the database function checks the token, expiry and one-order-per-link.
export async function submitOrder(f: FormData) {
  const t = await getT();
  const token = String(f.get("token") ?? "");
  const path = `/o/${token}`;
  const admin = supabaseAdmin();
  const ip = await clientIp();
  const [{ data: okIp }, { data: okToken }] = await Promise.all([
    admin.rpc("rate_limit_hit", { p_key: `submit-ip:${ip}`, p_max: 10, p_window_seconds: 600 }),
    admin.rpc("rate_limit_hit", { p_key: `submit-token:${token.slice(0, 64)}`, p_max: 5, p_window_seconds: 600 }),
  ]);
  if (!okIp || !okToken) back(path, "err", t("public.too_many"));

  const lines = f.getAll("product_id").map(String)
    .map((id) => ({ product_id: id, bags: toBags(f.get(`bags_${id}`)) ?? 0 })).filter((l) => l.bags > 0);
  if (!lines.length) back(path, "err", t("public.nothing"));
  const { error } = await admin.rpc("public_submit_order", {
    p_token: token, p_name: String(f.get("name") ?? "").slice(0, 120), p_phone: String(f.get("phone") ?? "").slice(0, 40), p_lines: lines.slice(0, 30),
  });
  if (error) back(path, "err", /expired/.test(error.message) ? t("public.expired") : publicError(error.message));
  redirect(`${path}?ok=${encodeURIComponent(t("public.thanks"))}`);
}
