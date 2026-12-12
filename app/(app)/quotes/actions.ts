"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { toBags, toMinor } from "@/lib/money";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { creditPass, dropPass } from "@/lib/credit-server";

const s = (f: FormData, k: string) => { const v = String(f.get(k) ?? "").trim(); return v === "" ? null : v; };

export async function createQuote(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const lines = f.getAll("product_id").map(String)
    .map((p) => ({ product_id: p, bags: toBags(f.get(`bags_${p}`)) ?? 0, unit_price_minor: toMinor(String(f.get(`price_${p}`) ?? "")) ?? undefined }))
    .filter((l) => l.bags > 0);
  if (!lines.length) back("/quotes", "err", t("public.nothing"));
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("create_quote", {
    p_branch: me.branch.id, p_customer: s(f, "customer_id"), p_lines: lines, p_valid_until: s(f, "valid_until"), p_note: s(f, "note"),
  });
  if (error) back("/quotes", "err", dbError(t, error.message));
  revalidatePath("/quotes");
  redirect(`/quotes/${data}`);
}

export async function convertQuote(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const id = String(f.get("quote_id"));
  const sb = await supabaseServer();
  const pass = await creditPass(sb, me, f, String(f.get("customer_id") ?? "") || null);
  const { data, error } = await sb.rpc("convert_quote", { p_quote: id });
  await dropPass(sb, pass);
  if (error) back(`/quotes/${id}`, "err", dbError(t, error.message));
  revalidatePath("/quotes");
  revalidatePath("/orders");
  redirect(`/orders/${data}?ok=${encodeURIComponent("Order made from the quote. Confirm it when the customer is ready.")}`);
}

export async function cancelQuote(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "sales_clerk"] });
  const id = String(f.get("quote_id"));
  const sb = await supabaseServer();
  const { error } = await sb.rpc("cancel_quote", { p_quote: id });
  if (error) back(`/quotes/${id}`, "err", dbError(t, error.message));
  revalidatePath("/quotes");
  back(`/quotes/${id}`, "ok", "Quote cancelled.");
}
