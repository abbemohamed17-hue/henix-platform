import Link from "next/link";
import { Shell } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { fmtDateTime } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

const TABLES = ["product_prices", "stock_moves", "receipts", "stock_counts", "orders", "invoices", "customer_payments", "expenses", "staff", "profiles", "profile_permissions", "invites"];

// Fields worth showing in one line; the full old/new rows are in the details.
function summary(row: Record<string, unknown> | null) {
  if (!row) return "";
  const keys = ["number", "staff_no", "full_name", "name", "status", "qty_bags", "reason", "price_minor", "amount_minor", "total_minor", "role", "is_active", "permission", "category"];
  return keys.filter((k) => row[k] !== undefined && row[k] !== null).map((k) => `${k}: ${row[k]}`).join(" · ");
}

export default async function ChangesPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner"] });
  const { t } = c;
  const sp = await searchParams;
  const table = one(sp.table);
  const page = Math.max(0, Number(one(sp.page)) || 0);
  const sb = await supabaseServer();
  let q = sb.from("audit_log").select("*").order("at", { ascending: false }).range(page * 50, page * 50 + 49);
  if (table) q = q.eq("table_name", table);
  const [{ data: rows }, { data: people }] = await Promise.all([q, sb.from("profiles").select("id, full_name")]);
  const who = new Map((people ?? []).map((p) => [p.id, p.full_name]));
  return (
    <Shell ctx={c} title={t("changes.title")} back="/overview">
      <form className="row" style={{ marginBottom: 12 }}>
        <select name="table" defaultValue={table}><option value="">{t("orders.all")}</option>{TABLES.map((x) => <option key={x} value={x}>{x}</option>)}</select>
        <button className="btn small secondary" type="submit">{t("common.show")}</button>
      </form>
      <div className="card table-wrap">
        <table className="small">
          <thead><tr><th>{t("common.date")}</th><th>{t("changes.who")}</th><th>{t("changes.what")}</th><th /></tr></thead>
          <tbody>
            {(rows ?? []).map((r) => (
              <tr key={r.id}>
                <td className="nowrap">{fmtDateTime(r.at)}</td>
                <td>{r.actor_id ? who.get(r.actor_id) ?? "—" : "system"}</td>
                <td><b>{r.table_name}</b> {r.action}<div className="muted">{summary(r.new ?? r.old)}</div></td>
                <td><details><summary>…</summary><pre style={{ whiteSpace: "pre-wrap", fontSize: 11 }}>{JSON.stringify({ old: r.old, new: r.new }, null, 1)}</pre></details></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="row" style={{ marginTop: 10 }}>
          {page > 0 && <Link className="btn small secondary" href={`/changes?table=${table}&page=${page - 1}`}>←</Link>}
          {(rows?.length ?? 0) === 50 && <Link className="btn small secondary" href={`/changes?table=${table}&page=${page + 1}`}>→</Link>}
        </div>
      </div>
    </Shell>
  );
}
