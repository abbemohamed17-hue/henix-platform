import { SubmitButton } from "@/components/SubmitButton";
import { StaffNoField } from "@/components/StaffNoField";
import { notFound, redirect } from "next/navigation";
import { Flash, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { fmtDate, pname } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { postDispatch } from "../../actions";

export default async function DispatchPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "sales_clerk"] });
  const { t } = c;
  const { id } = await params;
  const sb = await supabaseServer();
  const [{ data: o }, { data: lines }, { data: proposal }] = await Promise.all([
    sb.from("orders").select("id, number, status, customers(name)").eq("id", id).maybeSingle(),
    sb.from("order_lines").select("*, products(name, name_so)").eq("order_id", id).order("created_at"),
    sb.rpc("propose_lots", { p_order: id }),
  ]);
  if (!o) notFound();
  if (o.status !== "confirmed") redirect(`/orders/${id}`);
  const rows = (proposal ?? []) as { order_line_id: string; lot_id: string; lot_no: string; received_on: string; lot_bags: number; take_bags: number }[];
  return (
    <Shell ctx={c} title={`${t("dispatch.title")} · ${o.number}`} back={`/orders/${id}`}>
      <Flash sp={await searchParams} />
      <form action={postDispatch}>
        <input type="hidden" name="order_id" value={o.id} />
        <p className="muted small">{t("dispatch.proposed")}</p>
        {(lines ?? []).map((l) => {
          const mine = rows.filter((r) => r.order_line_id === l.id);
          const enough = mine.reduce((a, r) => a + r.take_bags, 0) >= l.bags;
          return (
            <div className="card" key={l.id}>
              <div className="row between"><h3 style={{ margin: 0 }}>{pname(l.products, c.locale)}</h3><b>{l.bags} {t("common.bags")}</b></div>
              {!enough && <div className="notice warn" style={{ marginTop: 8 }}>⚠ {t("orders.stock_warning")}</div>}
              <table className="small">
                <thead><tr><th>{t("stock.lot")}</th><th>{t("receipt.received_on")}</th><th className="right">{t("dispatch.in_lot")}</th><th className="right">{t("dispatch.take")}</th></tr></thead>
                <tbody>
                  {mine.map((r) => {
                    const key = `${r.order_line_id}|${r.lot_id}`;
                    return (
                      <tr key={key}>
                        <td>{r.lot_no}<input type="hidden" name="pick" value={key} /></td>
                        <td>{fmtDate(r.received_on)}</td>
                        <td className="right">{r.lot_bags}</td>
                        <td className="right"><input name={`take_${key}`} defaultValue={r.take_bags} inputMode="numeric" style={{ width: 80 }} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          );
        })}
        <div className="card">
          <div className="form-grid">
            <div className="field"><label>{t("dispatch.vehicle")}</label><input name="vehicle" /></div>
            <div className="field"><label>{t("dispatch.driver")}</label><input name="driver" /></div>
            <div className="field"><label>{t("dispatch.driver_phone")}</label><input name="driver_phone" inputMode="tel" /></div>
          </div>
          <StaffNoField label="Staff number of who loaded the bags" />
          <SubmitButton className="btn accent block">{t("dispatch.post")}</SubmitButton>
        </div>
      </form>
    </Shell>
  );
}
