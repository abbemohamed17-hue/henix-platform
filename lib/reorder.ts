/** "Order again" on the customer's page: the last order's bags matched to today's product list. */
export type ShopProduct = { id: string; name: string; bag_size_kg: number; price_minor: number; currency: string; stock: "in" | "low" | "out" };
export type LastOrder = { number: string; ordered_at: string; lines: { product_id: string; bags: number }[] };

/**
 * Lines to order again, at today's price. A product no longer sold, or sold out, is listed in
 * `gone` and left out of the form. Bags are whole numbers from 1 to 5000.
 */
export function againLines(last: LastOrder | null, products: ShopProduct[]) {
  const byId = new Map(products.map((p) => [p.id, p]));
  const lines: { product: ShopProduct; bags: number }[] = [];
  const gone: string[] = [];
  for (const l of last?.lines ?? []) {
    const p = byId.get(l.product_id);
    const bags = Math.min(5000, Math.max(0, Math.floor(Number(l.bags) || 0)));
    if (bags <= 0) continue;
    if (!p || p.stock === "out") { gone.push(p?.name ?? "A product we no longer sell"); continue; }
    lines.push({ product: p, bags });
  }
  const total = lines.reduce((s, l) => s + l.bags * Number(l.product.price_minor), 0);
  return { lines, gone, total, currency: lines[0]?.product.currency ?? null };
}
