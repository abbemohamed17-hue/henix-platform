import { demoEnabled } from "@/lib/demo";
import Link from "next/link";
import { Flash, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { fmtDateTime } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { uploadSheet } from "./actions";

export default async function ImportPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper"] });
  const { t, me } = c;
  const sb = await supabaseServer();
  const { data: batches } = await sb.from("import_batches").select("id, file_name, created_at, row_count, error_count, status, receipt_id")
    .eq("branch_id", me.branch.id).order("created_at", { ascending: false }).limit(20);
  return (
    <Shell ctx={c} title={t("import.title")} back="/">
      <Flash sp={await searchParams} />
      <div className="card">
        <form action={uploadSheet}>
          <div className="field">
            <label htmlFor="file">{t("import.choose_file")}</label>
            <input id="file" name="file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required />
          </div>
          <button className="btn" type="submit">{t("import.upload")}</button>
        </form>
        <p><a href="/import/template">{t("import.template")}</a>
          {demoEnabled() && <> · <a href="/import/template?sample=1">Demo: download a filled-in loading sheet to upload</a></>}</p>
      </div>
      <div className="card table-wrap">
        <h2>{t("import.history")}</h2>
        <table>
          <tbody>
            {(batches ?? []).map((b) => (
              <tr key={b.id}>
                <td><Link href={b.receipt_id ? `/receipts/${b.receipt_id}` : `/import/${b.id}`}>{b.file_name}</Link></td>
                <td className="small muted">{fmtDateTime(b.created_at)}</td>
                <td>{b.row_count}</td>
                <td><span className={`badge ${b.status === "receipt_created" ? "ok" : b.error_count ? "warn" : ""}`}>{b.status}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!batches?.length && <p className="muted">{t("common.none")}</p>}
      </div>
    </Shell>
  );
}
