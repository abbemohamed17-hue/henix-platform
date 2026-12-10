import { WaSend } from "@/components/WaSend";
import Link from "next/link";
import { Flash, Shell } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { appUrl, fmtDate } from "@/lib/format";
import { waLink } from "@/lib/phone";
import { LoggedLink } from "@/components/LoggedLink";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { revokeLink, shareLink } from "./actions";

export default async function LinksPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "sales_clerk"] });
  const { t, me } = c;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const [{ data: links }, { data: customers }] = await Promise.all([
    sb.from("order_links").select("id, token, expires_at, revoked_at, order_id, customers(name, phone), orders(number)")
      .eq("branch_id", me.branch.id).order("created_at", { ascending: false }).limit(50),
    sb.from("customers").select("id, name").eq("branch_id", me.branch.id).eq("is_walk_in", false).order("name"),
  ]);
  const rows = (links ?? []) as any[]; // eslint-disable-line @typescript-eslint/no-explicit-any
  const fresh = one(sp.new);
  const freshLink = rows.find((l) => l.token === fresh);
  const msg = (token: string) => t("links.message", { branch: me.branch.name, url: `${appUrl()}/o/${token}` });
  const now = new Date();
  return (
    <Shell ctx={c} title={t("links.title")} back="/">
      <Flash sp={sp} />
      {freshLink && (
        <div className="notice ok">
          <p style={{ marginTop: 0, wordBreak: "break-all" }}>{appUrl()}/o/{freshLink.token}</p>
          <WaSend phone={freshLink.customers?.phone} text={msg(freshLink.token)} />
        </div>
      )}
      <div className="card">
        <form action={shareLink} className="row" style={{ alignItems: "flex-end" }}>
          <div style={{ flex: 1, minWidth: 200 }}>
            <label>{t("links.for_customer")}</label>
            <select name="customer_id" defaultValue="">
              <option value="">{t("links.any_customer")}</option>
              {(customers ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
          <button className="btn accent" type="submit">{t("links.share")}</button>
        </form>
      </div>
      <div className="card table-wrap">
        <table className="small">
          <tbody>
            {rows.map((l) => {
              const expired = !!l.revoked_at || new Date(l.expires_at) < now;
              return (
                <tr key={l.id}>
                  <td>{l.customers?.name ?? "—"}</td>
                  <td>{l.order_id ? <Link href={`/orders/${l.order_id}`}>{l.orders?.number}</Link> : null}</td>
                  <td>{l.order_id ? <span className="badge ok">{t("links.used")}</span> : expired ? <span className="badge">{t("links.expired")}</span> : <span className="badge warn">{t("links.open")}</span>}</td>
                  <td>{t("links.expires")} {fmtDate(l.expires_at)}</td>
                  <td className="row">
                    {!expired && !l.order_id && <LoggedLink className="btn small wa" what="WhatsApp: order link" href={waLink(l.customers?.phone, msg(l.token))}>WhatsApp</LoggedLink>}
                    {!expired && (
                      <form action={revokeLink}><input type="hidden" name="id" value={l.id} />
                        <button className="btn small secondary" type="submit">{t("links.revoke")}</button></form>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!links?.length && <p className="muted">{t("common.none")}</p>}
      </div>
    </Shell>
  );
}
