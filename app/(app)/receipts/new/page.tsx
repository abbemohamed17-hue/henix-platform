import { todayLocal } from "@/lib/format";
import { Flash, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import Link from "next/link";
import { photoReadingEnabled } from "@/lib/import/photo-sheet";
import { ctx } from "@/lib/session";
import { newReceipt } from "../actions";

export default async function NewReceipt({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "storekeeper"] });
  const { t } = c;
  return (
    <Shell ctx={c} title={t("receipt.new")} back="/receipts">
      <Flash sp={await searchParams} />
      {photoReadingEnabled() && (
        <div className="notice">Have the paper? <Link href="/import"><b>{t("import.photo_title")}</b></Link>: every line is filled in for you.</div>
      )}
      <div className="card">
        <form action={newReceipt}>
          <div className="form-grid">
            <div className="field"><label>{t("receipt.received_on")}</label><input type="date" name="received_on" defaultValue={todayLocal()} /></div>
            <div className="field"><label>{t("receipt.truck")}</label><input name="truck_plate" /></div>
            <div className="field"><label>{t("receipt.driver")}</label><input name="driver_name" /></div>
            <div className="field"><label>{t("receipt.waybill")}</label><input name="waybill_ref" /></div>
            <div className="field"><label>{t("common.note")}</label><input name="note" /></div>
          </div>
          <button className="btn" type="submit">{t("common.save")}</button>
        </form>
      </div>
    </Shell>
  );
}
