import "server-only";
import { brandOf, HENIX_BRAND, type Brand } from "./company";
import { supabaseAdmin } from "./supabase/admin";

export type BrandKind = "order" | "customer" | "quote" | "lot" | "trip" | "shop" | "invite";

/** The brand of the company a public link or shop code belongs to; the default brand when unknown. */
export async function publicBrand(kind: BrandKind, key: string | null | undefined): Promise<Brand> {
  if (!key) return HENIX_BRAND;
  try {
    const { data } = await supabaseAdmin().rpc("public_brand", { p_kind: kind, p_key: key });
    return brandOf(data as Partial<Brand> | null);
  } catch {
    return HENIX_BRAND;
  }
}

/** The brand of the company a branch belongs to, read with whatever client the caller already uses. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function branchBrand(sb: any, branchId: string | null | undefined): Promise<Brand> {
  if (!branchId) return HENIX_BRAND;
  const { data } = await sb.from("branches").select("companies(name, short_name, logo_url, primary_color, accent_color, phone, whatsapp)")
    .eq("id", branchId).maybeSingle();
  return brandOf((data?.companies ?? null) as Partial<Brand> | null);
}
