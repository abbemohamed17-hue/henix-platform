import type { T } from "@/lib/i18n";
import { DEPARTMENTS } from "@/lib/log-departments";

// Suggested job titles. Free text: the owner can type any other title.
export const TITLE_SUGGESTIONS = [
  "Operator", "Machine operator", "Production supervisor", "Mill manager", "Storekeeper", "Gate clerk",
  "Sales clerk", "Cashier", "Accountant", "Auditor", "HR officer", "Driver", "Loader", "Mechanic",
  "Electrician", "Cleaner", "Security guard", "Quality controller", "Office assistant",
];

type Staff = { staff_no?: string; full_name?: string; title?: string | null; address?: string | null; phone?: string | null; email?: string | null; branch_id?: string; started_on?: string | null; department?: string | null };

export function StaffFields({ t, branches, s = {}, titles = [] }: {
  t: T; branches: { id: string; code: string; name: string }[]; s?: Staff; titles?: string[];
}) {
  const options = [...new Set([...TITLE_SUGGESTIONS, ...titles.filter(Boolean)])].sort();
  return (
    <div className="form-grid">
      <div className="field"><label>Staff number</label>
        <input name="staff_no" defaultValue={s.staff_no ?? ""} placeholder="Empty = next number (EMP-0001)" autoCapitalize="characters" />
        <small className="muted">Used on sales, stock taken out and production.</small></div>
      <div className="field"><label>{t("common.name")}</label><input name="full_name" defaultValue={s.full_name} required /></div>
      <div className="field"><label>Job title (optional)</label>
        <input name="title" list="title-suggestions" defaultValue={s.title ?? ""} placeholder="Pick or type any title" />
        <datalist id="title-suggestions">{options.map((o) => <option key={o} value={o} />)}</datalist></div>
      <div className="field"><label>{t("common.phone")}</label><input name="phone" inputMode="tel" defaultValue={s.phone ?? ""} /></div>
      <div className="field"><label>{t("common.email")}</label><input name="email" type="email" defaultValue={s.email ?? ""} /></div>
      <div className="field"><label>{t("common.address")}</label><input name="address" defaultValue={s.address ?? ""} /></div>
      <div className="field"><label>{t("common.branch")}</label>
        <select name="branch_id" defaultValue={s.branch_id} required>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}
        </select>
      </div>
      <div className="field"><label>Department (optional)</label>
        <select name="department" defaultValue={s.department ?? ""}>
          <option value="">Not set</option>
          {DEPARTMENTS.filter((d) => d.write).map((d) => <option key={d.v} value={d.v}>{d.l}</option>)}
        </select>
        <small className="muted">The role decides which screens they see; the department groups people and daily routines.</small></div>
      <div className="field"><label>{t("staff.started_on")}</label><input name="started_on" type="date" defaultValue={s.started_on ?? ""} /></div>
    </div>
  );
}
