import { ProductArt } from "@/components/ProductArt";
import { Flash, Money, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { formatMinor } from "@/lib/money";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { TAX_TYPE_LABEL } from "@/lib/etims";
import { addProduct, setEtimsCodes, setPrice, setProductActive, setReorder, setShelfLife } from "./actions";

export default async function ProductsPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner"] });
  const { t, me } = c;
  const sb = await supabaseServer();
  const [{ data: products }, { data: prices }, { data: settings }] = await Promise.all([
    sb.from("products").select("*").order("name"),
    sb.from("current_prices").select("*").eq("branch_id", me.branch.id),
    sb.from("product_branch_settings").select("*").eq("branch_id", me.branch.id),
  ]);
  return (
    <Shell ctx={c} title={t("menu.products")} back="/">
      <Flash sp={await searchParams} />
      <div className="notice info">Set your real price per bag for <b>{me.branch.name}</b> in <b>{me.branch.currency}</b>. Names and photos stay as they are. A new price counts from now; old orders and invoices keep the price they were sold at. Staff can still give a discount when they sell.</div>
      {(products ?? []).map((p) => {
        const price = prices?.find((x) => x.product_id === p.id);
        const st = settings?.find((x) => x.product_id === p.id);
        return (
          <div className="card" key={p.id}>
            <div className="row between">
              <ProductArt name={p.name} kg={p.bag_size_kg} size={56} />
              <div style={{ flex: 1 }}>
                <h3 style={{ margin: 0 }}>{c.locale === "so" && p.name_so ? p.name_so : p.name}</h3>
                <div className="muted small">{p.bag_size_kg} kg · {t("products.import_name")}: <b>{p.import_name}</b></div>
              </div>
              <div className="right">
                {price ? <b><Money minor={price.price_minor} currency={price.currency} /></b> : <span className="badge warn">{t("products.no_price")}</span>}
                {!p.is_active && <div><span className="badge warn">{t("common.inactive")}</span></div>}
              </div>
            </div>
            <div className="row" style={{ marginTop: 10, alignItems: "flex-end" }}>
              <form action={setPrice} className="row" style={{ alignItems: "flex-end" }}>
                <input type="hidden" name="product_id" value={p.id} />
                <div style={{ width: 140 }}><label>{t("products.new_price")} ({me.branch.currency})</label>
                  <input name="price" inputMode="decimal" placeholder={price ? formatMinor(price.price_minor, "").trim() : "0.00"} required /></div>
                <button className="btn small" type="submit">{t("common.save")}</button>
              </form>
              <form action={setReorder} className="row" style={{ alignItems: "flex-end" }}>
                <input type="hidden" name="product_id" value={p.id} />
                <div style={{ width: 170 }}><label>{t("products.reorder")}</label>
                  <input name="reorder" inputMode="numeric" defaultValue={st?.reorder_level_bags ?? 0} /></div>
                <label className="check"><input type="checkbox" name="is_sold_here" defaultChecked={st?.is_sold_here ?? true} /> {me.branch.code}</label>
                <button className="btn small secondary" type="submit">{t("common.save")}</button>
              </form>
              <form action={setShelfLife} className="row" style={{ alignItems: "flex-end" }}>
                <input type="hidden" name="product_id" value={p.id} />
                <div style={{ width: 170 }}><label>{t("products.shelf_life")}</label>
                  <input name="shelf_life_days" inputMode="numeric" defaultValue={p.shelf_life_days ?? 90} /></div>
                <button className="btn small secondary" type="submit">{t("common.save")}</button>
              </form>
              <form action={setProductActive}>
                <input type="hidden" name="product_id" value={p.id} />
                <input type="hidden" name="active" value={p.is_active ? "0" : "1"} />
                <button className="btn small secondary" type="submit">{p.is_active ? t("common.inactive") : t("common.active")}</button>
              </form>
            </div>
            {me.branch.currency === "KES" && (
              <details style={{ marginTop: 8 }}>
                <summary className="small">KRA eTIMS {p.etims_item_code && p.etims_tax_type ? <span className="badge ok">{p.etims_item_code} · {p.etims_tax_type}</span> : <span className="badge warn">codes missing</span>}</summary>
                <form action={setEtimsCodes} style={{ marginTop: 8 }}>
                  <input type="hidden" name="product_id" value={p.id} />
                  <p className="small muted">Needed to send Kenya invoices to KRA. The item code is the one KRA gives when the item is registered in eTIMS.</p>
                  <div className="form-grid">
                    <div className="field"><label>Item classification code</label><input name="etims_item_class_code" inputMode="numeric" defaultValue={p.etims_item_class_code ?? ""} placeholder="e.g. 10121500" /></div>
                    <div className="field"><label>Tax type</label>
                      <select name="etims_tax_type" defaultValue={p.etims_tax_type ?? ""}>
                        <option value="">Not set</option>
                        {Object.entries(TAX_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select></div>
                    <div className="field"><label>KRA item code</label><input name="etims_item_code" defaultValue={p.etims_item_code ?? ""} placeholder="KE2BGBG0000001" /></div>
                  </div>
                  <button className="btn small secondary" type="submit">{t("common.save")}</button>
                </form>
              </details>
            )}
          </div>
        );
      })}
      <div className="card">
        <h2>{t("products.add")}</h2>
        <form action={addProduct}>
          <div className="form-grid">
            <div className="field"><label>{t("products.name_en")}</label><input name="name" required /></div>
            <div className="field"><label>{t("products.name_so")}</label><input name="name_so" /></div>
            <div className="field"><label>{t("products.bag_size")}</label><input name="bag_size_kg" inputMode="decimal" required /></div>
            <div className="field"><label>{t("products.import_name")}</label><input name="import_name" required /></div>
          </div>
          <button className="btn" type="submit">{t("common.add")}</button>
        </form>
      </div>
    </Shell>
  );
}
