"use server";
import { redirect } from "next/navigation";
import { clientIp } from "@/lib/ip";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { publicError } from "@/lib/public-errors";

export type JoinState = { error?: string; known?: { name: string; phone: string } };

// Public sign-up with name + WhatsApp number. A new number goes straight to its own page.
// A number that is already a customer only gets a message: Henix sends the page on WhatsApp.
export async function joinShop(_prev: JoinState, f: FormData): Promise<JoinState> {
  if (String(f.get("website") ?? "") !== "") return { error: "Something went wrong. Please try again." };
  const admin = supabaseAdmin();
  const { data: ok } = await admin.rpc("rate_limit_hit", { p_key: `join-ip:${await clientIp()}`, p_max: 5, p_window_seconds: 600 });
  if (!ok) return { error: "Too many sign-ups from this phone. Please wait a few minutes." };
  const name = String(f.get("name") ?? "").trim().slice(0, 120);
  const phone = String(f.get("phone") ?? "").trim().slice(0, 40);
  const { data, error } = await admin.rpc("public_register_customer", {
    p_code: String(f.get("code") ?? ""), p_name: name, p_phone: phone, p_location: String(f.get("location") ?? "").trim().slice(0, 200),
  });
  if (error) return { error: /required|phone/i.test(error.message) && !/internal/.test(error.message) ? "Please write your name and a WhatsApp number." : publicError(error.message) };
  const r = data as { status: "new" | "known"; token?: string };
  if (r.status === "new" && r.token) redirect(`/c/${r.token}?welcome=1`);
  return { known: { name, phone } };
}
