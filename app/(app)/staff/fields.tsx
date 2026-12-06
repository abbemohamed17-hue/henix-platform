import type { T } from "@/lib/i18n";

type Staff = { full_name?: string; title?: string | null; address?: string | null; phone?: string | null; email?: string | null; branch_id?: string; started_on?: string | null };

export function StaffFields({ t, branches, s = {} }: { t: T; branches: { id: string; code: string; name: string }[]; s?: Staff }) {
  return (
    <div className="form-grid">
      <div className="field"><label>{t("common.name")}</label><input name="full_name" defaultValue={s.full_name} required /></div>
      <div className="field"><label>{t("common.title")}</label><input name="title" defaultValue={s.title ?? ""} /></div>
      <div className="field"><label>{t("common.phone")}</label><input name="phone" inputMode="tel" defaultValue={s.phone ?? ""} /></div>
      <div className="field"><label>{t("common.email")}</label><input name="email" type="email" defaultValue={s.email ?? ""} /></div>
      <div className="field"><label>{t("common.address")}</label><input name="address" defaultValue={s.address ?? ""} /></div>
      <div className="field"><label>{t("common.branch")}</label>
        <select name="branch_id" defaultValue={s.branch_id} required>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}
        </select>
      </div>
      <div className="field"><label>{t("staff.started_on")}</label><input name="started_on" type="date" defaultValue={s.started_on ?? ""} /></div>
    </div>
  );
}
