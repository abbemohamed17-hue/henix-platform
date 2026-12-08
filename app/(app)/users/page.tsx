import { appUrl } from "@/lib/format";
import { Flash, Shell } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { inviteAccountant, saveBranchHr, saveBranchWhatsapp, savePermissions, setActive } from "../staff/actions";

const PERMS = ["reports", "invoices", "payments", "expenses", "customer_balances", "orders", "stock", "mill", "payroll"] as const;
const DEFAULT = ["reports", "invoices", "payments", "expenses", "customer_balances"];

export default async function UsersPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner"] });
  const { t } = c;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const [{ data: profiles }, { data: perms }, { data: branches }, { data: allBranches }] = await Promise.all([
    sb.from("profiles").select("*").order("role").order("full_name"),
    sb.from("profile_permissions").select("*"),
    sb.from("branches").select("id, code, name").eq("kind", "sales").order("code"),
    sb.from("branches").select("id, code, name, whatsapp_number, hr_enabled").eq("is_active", true).order("code"),
  ]);
  const token = one(sp.invite);
  return (
    <Shell ctx={c} title={t("menu.users")} back="/">
      <Flash sp={sp} />
      {token && (
        <div className="card">
          <p className="small" style={{ wordBreak: "break-all" }}>{appUrl()}/invite/{token}</p>
        </div>
      )}
      <div className="card table-wrap">
        <table>
          <thead><tr><th>{t("common.name")}</th><th>{t("invite.role")}</th><th>{t("common.phone")} / {t("common.email")}</th><th>{t("common.status")}</th><th /></tr></thead>
          <tbody>
            {(profiles ?? []).map((p) => (
              <tr key={p.id}>
                <td>{p.full_name}</td>
                <td>{t(`role.${p.role}` as never)}</td>
                <td className="small">{p.phone ?? p.email}</td>
                <td><span className={`badge ${p.is_active ? "ok" : "warn"}`}>{p.is_active ? t("common.active") : t("common.inactive")}</span></td>
                <td>
                  {p.id !== c.me.id && (
                    <form action={setActive}>
                      <input type="hidden" name="profile_id" value={p.id} />
                      <input type="hidden" name="active" value={p.is_active ? "0" : "1"} />
                      <button className="btn secondary small" type="submit">{p.is_active ? t("users.deactivate") : t("users.activate")}</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {(profiles ?? []).filter((p) => p.role === "accountant").map((p) => {
        const mine = (perms ?? []).filter((x) => x.profile_id === p.id).map((x) => x.permission);
        return (
          <div className="card" key={p.id}>
            <h2>{p.full_name} · {t("users.permissions")}</h2>
            <form action={savePermissions}>
              <input type="hidden" name="profile_id" value={p.id} />
              <div className="form-grid">
                {PERMS.map((x) => (
                  <label className="check" key={x}><input type="checkbox" name="perm" value={x} defaultChecked={mine.includes(x)} /> {t(`perm.${x}`)}</label>
                ))}
              </div>
              <button className="btn" type="submit">{t("users.save_permissions")}</button>
            </form>
          </div>
        );
      })}

      <div className="card">
        <h2>{t("users.invite_accountant")}</h2>
        <form action={inviteAccountant}>
          <div className="form-grid">
            <div className="field"><label>{t("common.name")}</label><input name="full_name" required /></div>
            <div className="field"><label>{t("common.email")}</label><input name="email" type="email" required /></div>
            <div className="field"><label>{t("common.branch")}</label>
              <select name="branch_id" defaultValue="">
                <option value="">{t("common.all_branches")}</option>
                {(branches ?? []).map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}
              </select>
            </div>
          </div>
          <label>{t("users.permissions")}</label>
          <div className="form-grid">
            {PERMS.map((x) => (
              <label className="check" key={x}><input type="checkbox" name="perm" value={x} defaultChecked={DEFAULT.includes(x)} /> {t(`perm.${x}`)}</label>
            ))}
          </div>
          <button className="btn accent" type="submit">{t("users.invite_accountant")}</button>
        </form>
      </div>
      <div className="card">
        <h2>HR module per branch</h2>
        <p className="muted small">Leave, shifts, attendance and payslips. Optional: switch it off where it is not used. The staff register with staff numbers stays.</p>
        {(allBranches ?? []).map((b) => (
          <form key={b.id} action={saveBranchHr} className="row" style={{ marginTop: 6 }}>
            <input type="hidden" name="branch_id" value={b.id} />
            <b style={{ minWidth: 120 }}>{b.code} · {b.name}</b>
            <label className="row" style={{ gap: 6 }}><input type="checkbox" name="hr_enabled" defaultChecked={b.hr_enabled !== false} /> HR on</label>
            <button className="btn secondary small" type="submit">{t("common.save")}</button>
          </form>
        ))}
      </div>
      <div className="card">
        <h2>WhatsApp number per branch</h2>
        <p className="muted small">Customers write to this number from order links and the web shop.</p>
        {(allBranches ?? []).map((b) => (
          <form key={b.id} action={saveBranchWhatsapp} className="row" style={{ marginTop: 6 }}>
            <input type="hidden" name="branch_id" value={b.id} />
            <b style={{ minWidth: 120 }}>{b.code} · {b.name}</b>
            <input name="whatsapp" defaultValue={b.whatsapp_number ?? ""} placeholder="+254 712 345 678" inputMode="tel" style={{ maxWidth: 200 }} />
            <button className="btn secondary small" type="submit">{t("common.save")}</button>
          </form>
        ))}
      </div>
    </Shell>
  );
}
