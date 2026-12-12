import "server-only";
import type { CreditNumbers } from "./credit";
import type { CustomerList, Tier } from "./pricing";
import type { Me } from "./session";
import type { supabaseServer } from "./supabase/server";

type SB = Awaited<ReturnType<typeof supabaseServer>>;
export type CustomerTerms = { credit: CreditNumbers; list: CustomerList; listName: string | null };

/** Credit numbers and price list of every active customer of the branch (owner and sales clerk only, RLS). */
export async function loadTerms(sb: SB, branchId: string, customerId?: string): Promise<Record<string, CustomerTerms>> {
  let q = sb.from("customer_credit").select("customer_id, credit_limit_minor, used_minor, overdue_days, price_list_id").eq("branch_id", branchId);
  if (customerId) q = q.eq("customer_id", customerId);
  const [{ data: credit }, { data: lists }, { data: items }, { data: tiers }] = await Promise.all([
    q,
    sb.from("price_lists").select("id, name").eq("branch_id", branchId).eq("is_active", true),
    sb.from("price_list_items").select("price_list_id, product_id, price_minor").eq("branch_id", branchId),
    sb.from("price_list_tiers").select("price_list_id, product_id, min_bags, price_minor, percent_off").eq("branch_id", branchId),
  ]);
  const byList: Record<string, { name: string; list: NonNullable<CustomerList> }> = {};
  for (const l of lists ?? []) byList[l.id] = { name: l.name, list: { items: {}, tiers: [] } };
  for (const i of items ?? []) if (byList[i.price_list_id]) byList[i.price_list_id].list.items[i.product_id] = Number(i.price_minor);
  for (const t of tiers ?? []) byList[t.price_list_id]?.list.tiers.push({
    product_id: t.product_id, min_bags: Number(t.min_bags),
    price_minor: t.price_minor === null ? null : Number(t.price_minor), percent_off: t.percent_off === null ? null : Number(t.percent_off),
  } satisfies Tier);
  const out: Record<string, CustomerTerms> = {};
  for (const r of credit ?? []) {
    const l = r.price_list_id ? byList[r.price_list_id] : undefined;
    out[r.customer_id] = {
      credit: { limit: r.credit_limit_minor === null ? null : Number(r.credit_limit_minor), used: Number(r.used_minor), overdueDays: Number(r.overdue_days) },
      list: l?.list ?? null, listName: l?.name ?? null,
    };
  }
  return out;
}

/** Owner ticked "let this one through": a one-time pass for the customer, used by the next blocked check.
 *  Returns the pass id so the caller can withdraw it when the sale did not need it or failed. */
export async function creditPass(sb: SB, me: Me, f: FormData, customerId: string | null): Promise<string | null> {
  if (f.get("credit_override") !== "1" || me.role !== "owner" || !customerId) return null;
  const { data } = await sb.rpc("allow_credit_once", { p_customer: customerId, p_reason: String(f.get("override_reason") ?? "") });
  return (data as string | null) ?? null;
}

export async function dropPass(sb: SB, id: string | null) {
  if (id) await sb.rpc("withdraw_credit_pass", { p_pass: id });
}
