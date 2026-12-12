import { demoEnabled } from "@/lib/demo";
import Link from "next/link";
import { Flash, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { fmtDateTime } from "@/lib/format";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { PhotoInput } from "@/components/PhotoInput";
import { SubmitButton } from "@/components/SubmitButton";
import { photoReadingEnabled } from "@/lib/import/photo-sheet";
import { uploadPhoto, uploadSheet } from "./actions";

export const maxDuration = 120; // reading a photo with AI can take up to a minute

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
        <p className="eyebrow">Starting with the system?</p>
        <h2>Bring in the stock you have today</h2>
        <ol className="small" style={{ paddingLeft: 18 }}>
          <li>{/* oxlint-disable-next-line nextjs/no-html-link-for-pages -- a file download, not a page */}<a href="/import/template?opening=1"><b>Download the opening stock sheet</b></a>: every product is already listed.</li>
          <li>Type the bags you have now and the cost per bag. Leave products you do not have empty.</li>
          <li>Upload it below, check the preview and press Post. Your stock starts from there.</li>
        </ol>
      </div>
      <div className="card">
        <p className="eyebrow">Fastest</p>
        <h2>{t("import.photo_title")}</h2>
        {photoReadingEnabled() ? (
          <form action={uploadPhoto}>
            <p className="small">{t("import.photo_help")}</p>
            <PhotoInput name="photo" label={t("import.photo_choose")} required camera={false} />
            <SubmitButton className="btn accent" pendingText="Reading the photo… (up to a minute)">{t("import.photo_read")}</SubmitButton>
          </form>
        ) : <p className="muted small">{t("import.photo_off")}</p>}
      </div>
      <div className="card">
        <p className="eyebrow">Truck from Nairobi or a loading sheet</p>
        <form action={uploadSheet}>
          <div className="field">
            <label htmlFor="file">{t("import.choose_file")}</label>
            <input id="file" name="file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required />
          </div>
          <button className="btn" type="submit">{t("import.upload")}</button>
        </form>
        {/* oxlint-disable-next-line nextjs/no-html-link-for-pages -- file downloads, not pages */}
        <p><a href="/import/template">{t("import.template")}</a>
          {/* oxlint-disable-next-line nextjs/no-html-link-for-pages -- a file download */}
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
