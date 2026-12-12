// Price per bag for a customer (A3), the same rule as _customer_price in migration 0062:
// the customer's price list price (or the normal price when the list has none for the product),
// lowered by the best volume tier reached. Integer minor units; percent off rounds down.

export type Tier = { product_id: string | null; min_bags: number; price_minor: number | null; percent_off: number | null };
export type CustomerList = { items: Record<string, number>; tiers: Tier[] } | null;

export function customerPrice(normal: number, list: CustomerList, productId: string, bags: number): number {
  if (!list) return normal;
  const base = list.items[productId] ?? normal;
  let best = base;
  for (const t of list.tiers) {
    if (t.product_id !== null && t.product_id !== productId) continue;
    if (t.min_bags > Math.max(1, bags)) continue;
    const p = t.price_minor ?? Math.floor((base * (100 - (t.percent_off ?? 0))) / 100);
    if (p < best) best = p;
  }
  return best;
}

/** Final prices of the tiers a product has (for "100+ bags: $21.00" hints), lowest quantity first. */
export function tierHints(normal: number, list: CustomerList, productId: string): { min_bags: number; price_minor: number }[] {
  if (!list) return [];
  const one = customerPrice(normal, list, productId, 1);
  const mins = [...new Set(list.tiers.filter((t) => t.product_id === null || t.product_id === productId).map((t) => t.min_bags))].sort((a, b) => a - b);
  return mins.map((m) => ({ min_bags: m, price_minor: customerPrice(normal, list, productId, m) })).filter((x) => x.price_minor < one);
}
