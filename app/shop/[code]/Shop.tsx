"use client";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useMemo, useState } from "react";
import { ProductArt } from "@/components/ProductArt";
import { placeShopOrder, type ShopState } from "./actions";

export type ShopProduct = { id: string; name: string; bag_size_kg: number; price_minor: number; currency: string; stock: "in" | "low" | "out" };

const money = (minor: number, cur: string) => `${cur === "USD" ? "$" : cur + " "}${(minor / 100).toFixed(2)}`;
const group = (name: string) => /dairy/i.test(name) ? "Dairy" : /kienyeji/i.test(name) ? "Kienyeji" : /broiler/i.test(name) ? "Broiler" : /layer/i.test(name) ? "Layers" : "Other";

export type ShopTexts = { title?: string | null; text?: string | null; promises?: string | null };

export function Shop({ code, branch, products, refCode, whatsapp, texts = {} }: {
  code: string; branch: string; products: ShopProduct[]; refCode: string; whatsapp: string | null; texts?: ShopTexts;
}) {
  const promises = (texts.promises?.trim() ? texts.promises.split(/\s*[;\n]\s*/) : ["Fresh from our mill", "Delivery or pickup", "Confirmed by phone or WhatsApp"]).filter(Boolean);
  const key = `henix-basket-${code}`;
  const [basket, setBasket] = useState<Record<string, number>>({});
  const [filter, setFilter] = useState("All");
  const [open, setOpen] = useState(false);
  const [how, setHow] = useState<"delivery" | "pickup">("delivery");
  const [state, action, pending] = useActionState<ShopState, FormData>(placeShopOrder, {});
  const router = useRouter();
  const done = state.redirectTo;

  // oxlint-disable-next-line react/set-state-in-effect -- localStorage exists only after hydration
  useEffect(() => { try { setBasket(JSON.parse(localStorage.getItem(key) ?? "{}")); } catch { /* new basket */ } }, [key]);
  useEffect(() => { localStorage.setItem(key, JSON.stringify(basket)); }, [key, basket]);
  // the order is placed: empty the saved basket so a new visit starts clean
  useEffect(() => {
    if (!done) return;
    try { localStorage.removeItem(key); } catch { /* storage blocked */ }
    // oxlint-disable-next-line react/set-state-in-effect -- runs once, after the server confirmed the order
    setBasket({});
    router.push(done);
  }, [done, key, router]);

  const groups = useMemo(() => ["All", ...Array.from(new Set(products.map((p) => group(p.name))))], [products]);
  const shown = products.filter((p) => filter === "All" || group(p.name) === filter);
  const items = products.filter((p) => (basket[p.id] ?? 0) > 0);
  const count = items.reduce((a, p) => a + basket[p.id], 0);
  const cur = products[0]?.currency ?? "USD";
  const total = items.reduce((a, p) => a + basket[p.id] * p.price_minor, 0);
  const set = (id: string, n: number) => setBasket((b) => ({ ...b, [id]: Math.max(0, Math.min(5000, Math.floor(n) || 0)) }));

  return (
    <>
      <section className="shop-hero">
        <h1>{texts.title?.trim() || `Quality animal feed, delivered in ${branch}`}</h1>
        <p>{texts.text?.trim() || "Poultry, layers, kienyeji and dairy feed from the Henix mill in Kenya. Choose your bags, send the order, and we call you to confirm."}</p>
        <div className="shop-promises">{promises.map((x) => <span key={x}>✓ {x}</span>)}</div>
      </section>

      <div className="shop-chips">
        {groups.map((g) => <button key={g} type="button" className={`chip ${filter === g ? "on" : ""}`} onClick={() => setFilter(g)}>{g}</button>)}
      </div>

      <div className="shop-grid">
        {shown.map((p) => {
          const n = basket[p.id] ?? 0;
          return (
            <div className="shop-card" key={p.id}>
              <div className="shop-img">
                <ProductArt name={p.name} kg={p.bag_size_kg} size={220} />
                <span className="shop-stock">{p.stock === "out" ? <span className="badge warn">Sold out</span> : p.stock === "low" ? <span className="badge warn">Few left</span> : <span className="badge ok">In stock</span>}</span>
              </div>
              <div className="shop-name">{p.name}</div>
              <div className="shop-price">{money(p.price_minor, p.currency)} <small>/ {Number(p.bag_size_kg)} kg bag</small></div>
              {p.stock !== "out" && (n === 0
                ? <button type="button" className="btn accent block" onClick={() => set(p.id, 1)}>Add to basket</button>
                : <div className="qty">
                    <button type="button" onClick={() => set(p.id, n - 1)} aria-label="Less">−</button>
                    <input inputMode="numeric" value={n} onChange={(e) => set(p.id, Number(e.target.value))} aria-label="Bags" />
                    <button type="button" onClick={() => set(p.id, n + 1)} aria-label="More">+</button>
                  </div>)}
            </div>
          );
        })}
      </div>

      {whatsapp && (
        <p className="shop-help">Questions? <a target="_blank" rel="noreferrer" href={`https://wa.me/${whatsapp.replace(/\D/g, "")}?text=${encodeURIComponent("Hello Henix, I have a question about feed.")}`}>Message us on WhatsApp</a></p>
      )}

      {count > 0 && !open && (
        <button type="button" className="basket-bar" onClick={() => setOpen(true)}>
          <span>🛒 {count} bag{count === 1 ? "" : "s"}</span><b>{money(total, cur)}</b><span>Checkout →</span>
        </button>
      )}

      {open && (
        <div className="sheet" role="dialog" aria-label="Your basket">
          <div className="sheet-body">
            <div className="row between"><h2 style={{ margin: 0 }}>Your basket</h2><button type="button" className="btn small secondary" onClick={() => setOpen(false)}>Close</button></div>
            {items.map((p) => (
              <div className="row between basket-line" key={p.id}>
                <span>{p.name}</span>
                <span className="qty small-qty">
                  <button type="button" onClick={() => set(p.id, basket[p.id] - 1)}>−</button>
                  <b>{basket[p.id]}</b>
                  <button type="button" onClick={() => set(p.id, basket[p.id] + 1)}>+</button>
                </span>
                <b>{money(basket[p.id] * p.price_minor, cur)}</b>
              </div>
            ))}
            <div className="row between" style={{ fontSize: "1.15rem", margin: "8px 0 14px" }}><span>Total</span><b>{money(total, cur)}</b></div>

            <form action={action}>
              <input type="hidden" name="code" value={code} />
              <input type="hidden" name="ref" value={refCode} />
              <input type="hidden" name="basket" value={JSON.stringify(items.map((p) => ({ id: p.id, qty: basket[p.id] })))} />
              <input name="website" tabIndex={-1} autoComplete="off" className="hp" aria-hidden="true" />
              <div className="field"><label>Your name</label><input name="name" required autoComplete="name" /></div>
              <div className="field"><label>Your phone / WhatsApp</label><input name="phone" required inputMode="tel" autoComplete="tel" placeholder="+252 61 ..." /></div>
              <div className="field"><label>Delivery or pickup?</label>
                <div className="row">
                  <label className={`chip ${how === "delivery" ? "on" : ""}`}><input type="radio" name="how" value="delivery" checked={how === "delivery"} onChange={() => setHow("delivery")} /> Deliver to me</label>
                  <label className={`chip ${how === "pickup" ? "on" : ""}`}><input type="radio" name="how" value="pickup" checked={how === "pickup"} onChange={() => setHow("pickup")} /> I pick up</label>
                </div>
              </div>
              {how === "delivery" && <div className="field"><label>Delivery address or area</label><input name="address" placeholder="District, street, landmark" /></div>}
              <div className="field"><label>Who receives the order? (if not you)</label><input name="receiver" placeholder="Name" /></div>
              <div className="field"><input name="receiver_phone" inputMode="tel" placeholder="Receiver's phone" /></div>
              <div className="field"><label>Message to Henix (optional)</label><textarea name="note" rows={2} maxLength={500} placeholder="For example: deliver after 2 pm" /></div>
              {state.error && <div className="notice warn">{state.error}</div>}
              <button className="btn accent block" type="submit" disabled={pending}>{pending ? "Sending…" : `Send order · ${money(total, cur)}`}</button>
              <p className="small muted" style={{ textAlign: "center" }}>You pay when Henix confirms the order. Prices per bag.</p>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
