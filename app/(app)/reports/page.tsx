import { isoDateOr, todayLocal } from "@/lib/format";
import Link from "next/link";
import { Shell } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { formatMinor } from "@/lib/money";
import { getReport, REPORTS, sumCol, type ReportId } from "@/lib/reports";
import { ctx } from "@/lib/session";

export default async function ReportsPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner"], perm: "reports" });
  const { t, me } = c;
  const sp = await searchParams;
  const today = todayLocal();
  const from = isoDateOr(one(sp.from), today.slice(0, 8) + "01");
  const to = isoDateOr(one(sp.to), today);
  const id = (REPORTS as readonly string[]).includes(one(sp.r)) ? (one(sp.r) as ReportId) : "by_day";
  const rep = await getReport(id, me.branch.id, me.branch.currency, from, to, t);
  const qs = (r: string) => `?r=${r}&from=${from}&to=${to}`;
  return (
    <Shell ctx={c} title={t("reports.title")} back="/">
      {me.role === "accountant" && <div className="notice info">{t("common.read_only")}</div>}
      <form className="card row" style={{ alignItems: "flex-end" }}>
        <input type="hidden" name="r" value={id} />
        <div><label>{t("common.from")}</label><input type="date" name="from" defaultValue={from} /></div>
        <div><label>{t("common.to")}</label><input type="date" name="to" defaultValue={to} /></div>
        <button className="btn secondary" type="submit">{t("common.show")}</button>
      </form>
      <div className="row" style={{ marginBottom: 12 }}>
        {REPORTS.map((r) => <Link key={r} className={`btn small ${r === id ? "" : "secondary"}`} href={`/reports${qs(r)}`}>{t(`reports.${r}` as never)}</Link>)}
      </div>
      <div className="card table-wrap">
        <div className="row between"><h2>{t(rep.title)}</h2>
          <a className="btn small accent" href={`/api/export/${id}${qs(id).replace("?r=" + id, "?x=1")}`}>{t("common.export_excel")}</a></div>
        <table>
          <thead><tr>{rep.cols.map((col) => <th key={col.key} className={col.money || col.num ? "right" : ""}>{t(col.label)}</th>)}</tr></thead>
          <tbody>
            {rep.rows.map((r, i) => (
              <tr key={i}>{rep.cols.map((col) => <td key={col.key} className={col.money || col.num ? "right" : ""}>{col.money ? formatMinor(Number(r[col.key]), rep.currency) : String(r[col.key] ?? "")}</td>)}</tr>
            ))}
            {rep.rows.length > 0 && (
              <tr>{rep.cols.map((col, i) => <td key={col.key} className={col.money || col.num ? "right" : ""}><b>{i === 0 ? t("common.total") : col.money ? formatMinor(sumCol(rep, col.key), rep.currency) : col.num ? sumCol(rep, col.key) : ""}</b></td>)}</tr>
            )}
          </tbody>
        </table>
        {!rep.rows.length && <p className="muted">{t("common.none")}</p>}
      </div>
    </Shell>
  );
}
