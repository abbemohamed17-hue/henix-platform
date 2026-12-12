import Link from "next/link";
import { Flash, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { fmtDate } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

export default async function ReceiptsPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper"], perm: "stock" });
  const { t, me } = c;
  const sp = await searchParams;
  const showUndone = sp.cancelled === "1";
  const sb = await supabaseServer();
  let q = sb.from("receipts").select("id, number, received_on, truck_plate, status, source")
    .eq("branch_id", me.branch.id).order("status").order("created_at", { ascending: false }).limit(50);
  if (!showUndone) q = q.neq("status", "cancelled");
  const [{ data }, { count: undone }] = await Promise.all([
    q, sb.from("receipts").select("id", { count: "exact", head: true }).eq("branch_id", me.branch.id).eq("status", "cancelled"),
  ]);
  return (
    <Shell ctx={c} title={t("receipt.title")} back="/">
      <Flash sp={sp} />
      {me.role !== "accountant" && (
        <div className="row" style={{ marginBottom: 14 }}>
          <Link className="btn" href="/import">{t("menu.import")}</Link>
          <Link className="btn secondary" href="/receipts/new">{t("receipt.new")}</Link>
        </div>
      )}
      <div className="card table-wrap">
        <table>
          <tbody>
            {(data ?? []).map((r) => (
              <tr key={r.id}>
                <td><Link href={`/receipts/${r.id}`}>{r.number ?? t("receipt.draft")}</Link></td>
                <td>{fmtDate(r.received_on)}</td>
                <td>{r.truck_plate}</td>
                <td><span className={`badge ${r.status === "posted" ? "ok" : "warn"}`}>{r.status === "posted" ? t("receipt.posted") : r.status === "cancelled" ? t("receipt.undone") : t("receipt.draft")}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data?.length && <p className="muted">{t("common.none")}</p>}
        {(undone ?? 0) > 0 && (
          <p className="small" style={{ marginTop: 10 }}>
            {showUndone ? <Link href="/receipts">{t("receipt.hide_undone")}</Link> : <Link href="/receipts?cancelled=1">{t("receipt.show_undone", { n: undone ?? 0 })}</Link>}
          </p>
        )}
      </div>
    </Shell>
  );
}
