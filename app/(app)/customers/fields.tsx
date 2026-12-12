import type { T } from "@/lib/i18n";

type C = { name?: string; phone?: string | null; location?: string | null; area?: string | null; credit_limit_minor?: number | null; note?: string | null };

export function CustomerFields({ t, currency, c = {} }: { t: T; currency: string; c?: C }) {
  return (
    <div className="form-grid">
      <div className="field"><label>{t("common.name")}</label><input name="name" defaultValue={c.name} required /></div>
      <div className="field"><label>{t("common.phone")}</label><input name="phone" inputMode="tel" defaultValue={c.phone ?? ""} /></div>
      <div className="field"><label>{t("customers.location")}</label><input name="location" defaultValue={c.location ?? ""} /></div>
      <div className="field"><label>{t("customers.area")} ({t("common.optional")})</label><input name="area" maxLength={60} placeholder="Hodan, Wadajir…" defaultValue={c.area ?? ""} /></div>
      <div className="field"><label>{t("customers.credit_limit")} ({currency}, {t("common.optional")})</label>
        <input name="credit_limit" inputMode="decimal" defaultValue={c.credit_limit_minor != null ? (Number(c.credit_limit_minor) / 100).toFixed(2) : ""} /></div>
      <div className="field"><label>{t("common.note")}</label><input name="note" defaultValue={c.note ?? ""} /></div>
    </div>
  );
}
