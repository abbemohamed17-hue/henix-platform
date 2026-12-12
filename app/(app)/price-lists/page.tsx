import Link from "next/link";
import { Flash, Shell } from "@/components/Shell";
import { SubmitButton } from "@/components/SubmitButton";
import { one, type SP } from "@/lib/flash";
import { formatMinor } from "@/lib/money";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { addTier, removeTier, saveItems, saveList } from "./actions";

/** Owner: price lists per customer group or zone, with volume prices. Customers get a list on their card. */
export default async function PriceListsPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner"] });
  const { t, me } = c;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const cur = me.branch.currency;
  const [{ data: lists }, { data: counts }] = await Promise.all([
    sb.from("price_lists").select("*").eq("branch_id", me.branch.id).order("name"),
    sb.from("customers").select("price_list_id").eq("branch_id", me.branch.id).eq("is_active", true).not("price_list_id", "is", null),
  ]);
  const selected = (lists ?? []).find((l) => l.id === one(sp.list));
  const used = (id: string) => (counts ?? []).filter((x) => x.price_list_id === id).length;
  const m = (v: number | string) => formatMinor(v, cur);

  let detail = null;
  if (selected) {
    const [{ data: products }, { data: prices }, { data: items }, { data: tiers }] = await Promise.all([
      sb.from("products").select("id, name").eq("is_active", true).order("name"),
      sb.from("current_prices").select("product_id, price_minor").eq("branch_id", me.branch.id),
      sb.from("price_list_items").select("product_id, price_minor").eq("price_list_id", selected.id),
      sb.from("price_list_tiers").select("*").eq("price_list_id", selected.id).order("min_bags"),
    ]);
    const sold = (products ?? []).filter((p) => prices?.some((x) => x.product_id === p.id));
    const pName = (id: string | null) => (id ? sold.find((p) => p.id === id)?.name ?? "—" : "All products");
    detail = (
      <>
        <form action={saveList} className="card">
          <h2>{selected.name}</h2>
          <input type="hidden" name="list_id" value={selected.id} />
          <div className="form-grid">
            <div className="field"><label>{t("common.name")}</label><input name="name" defaultValue={selected.name} maxLength={60} required /></div>
            <div className="field"><label>{t("common.note")}</label><input name="note" defaultValue={selected.note ?? ""} maxLength={300} /></div>
            <div className="field"><label>In use</label>
              <select name="is_active" defaultValue={selected.is_active ? "1" : "0"}><option value="1">Yes</option><option value="0">No (customers pay normal prices)</option></select></div>
          </div>
          <SubmitButton className="btn secondary">{t("common.save")}</SubmitButton>
        </form>

        <form action={saveItems} className="card">
          <h2>Prices per bag ({cur})</h2>
          <p className="small muted">Empty = this list uses the normal price for that product.</p>
          <input type="hidden" name="list_id" value={selected.id} />
          <table><tbody>
            {sold.map((p) => {
              const normal = prices!.find((x) => x.product_id === p.id)!.price_minor;
              const it = items?.find((x) => x.product_id === p.id);
              const was = it ? (Number(it.price_minor) / 100).toFixed(2) : "";
              return (
                <tr key={p.id}>
                  <td>{p.name}<div className="small muted">Normal {m(normal)}</div></td>
                  <td style={{ width: 130 }}>
                    <input type="hidden" name="product_id" value={p.id} />
                    <input type="hidden" name={`was_${p.id}`} value={was} />
                    <input name={`price_${p.id}`} inputMode="decimal" defaultValue={was} placeholder={(Number(normal) / 100).toFixed(2)} aria-label={`Price of ${p.name}`} />
                  </td>
                </tr>
              );
            })}
          </tbody></table>
          <SubmitButton className="btn accent">{t("common.save")}</SubmitButton>
        </form>

        <div className="card">
          <h2>Volume prices</h2>
          <p className="small muted">From a number of bags in one order: a fixed price per bag, or a percentage off this list&apos;s price. The lowest price reached counts.</p>
          {(tiers ?? []).length > 0 && (
            <table className="small"><tbody>
              {(tiers ?? []).map((x) => (
                <tr key={x.id}>
                  <td>{x.min_bags}+ bags</td><td>{pName(x.product_id)}</td>
                  <td>{x.price_minor !== null ? m(x.price_minor) : `${x.percent_off}% off`}</td>
                  <td><form action={removeTier}><input type="hidden" name="list_id" value={selected.id} /><input type="hidden" name="tier_id" value={x.id} />
                    <button className="btn small secondary" type="submit">Remove</button></form></td>
                </tr>
              ))}
            </tbody></table>
          )}
          <form action={addTier} className="form-grid" style={{ marginTop: 10 }}>
            <input type="hidden" name="list_id" value={selected.id} />
            <div className="field"><label>From bags</label><input name="min_bags" inputMode="numeric" placeholder="100" required /></div>
            <div className="field"><label>Product</label>
              <select name="product_id" defaultValue=""><option value="">All products (percentage only)</option>
                {sold.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
            <div className="field"><label>Kind</label>
              <select name="kind" defaultValue="percent"><option value="percent">% off</option><option value="price">Price per bag ({cur})</option></select></div>
            <div className="field"><label>Value</label><input name="value" inputMode="decimal" placeholder="5" required /></div>
            <SubmitButton className="btn secondary">Add volume price</SubmitButton>
          </form>
        </div>
      </>
    );
  }

  return (
    <Shell ctx={c} title={t("menu.price_lists")} back={selected ? "/price-lists" : "/"}>
      <Flash sp={sp} />
      {!selected && (
        <>
          <div className="notice info">A price list is a set of prices for a group of customers or a zone, for example &quot;Wholesale&quot; or &quot;Zone Hiiraan&quot;. Give a customer a list on their customer card. Orders, quotes and the customer&apos;s own order link then use these prices. Staff can still give a discount below them.</div>
          <div className="card table-wrap">
            <table><tbody>
              {(lists ?? []).map((l) => (
                <tr key={l.id}>
                  <td><Link href={`/price-lists?list=${l.id}`}><b>{l.name}</b></Link>{l.note && <div className="small muted">{l.note}</div>}</td>
                  <td className="small">{used(l.id)} customer{used(l.id) === 1 ? "" : "s"}</td>
                  <td>{l.is_active ? <span className="badge ok">In use</span> : <span className="badge warn">{t("common.inactive")}</span>}</td>
                </tr>
              ))}
              {(lists ?? []).length === 0 && <tr><td className="muted">No price lists yet.</td></tr>}
            </tbody></table>
          </div>
          <form action={saveList} className="card">
            <h2>New price list</h2>
            <div className="form-grid">
              <div className="field"><label>{t("common.name")}</label><input name="name" placeholder="Wholesale" maxLength={60} required /></div>
              <div className="field"><label>{t("common.note")}</label><input name="note" maxLength={300} /></div>
            </div>
            <SubmitButton className="btn accent">{t("common.save")}</SubmitButton>
          </form>
        </>
      )}
      {detail}
    </Shell>
  );
}
