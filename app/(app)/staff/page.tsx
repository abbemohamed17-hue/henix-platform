import { deptLabel } from "@/lib/log-departments";
import Link from "next/link";
import { Flash, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { saveStaff } from "./actions";
import { StaffFields } from "./fields";

export default async function StaffPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "hr"] });
  const { t } = c;
  const sb = await supabaseServer();
  const [{ data: staff }, { data: profiles }, { data: invites }, { data: branches }] = await Promise.all([
    sb.from("staff").select("*").order("staff_no"),
    sb.from("profiles").select("staff_id, role, is_active"),
    sb.from("invites").select("staff_id, used_at, expires_at, revoked_at"),
    sb.from("branches").select("id, code, name").order("code"),
  ]);
  const bmap = new Map((branches ?? []).map((b) => [b.id, b.code]));
  return (
    <Shell ctx={c} title={t("menu.staff")} back="/">
      <Flash sp={await searchParams} />
      <div className="card table-wrap">
        <table>
          <thead><tr><th>{t("staff.number")}</th><th>{t("common.name")}</th><th>{t("common.title")}</th><th>Department</th><th>{t("common.branch")}</th><th>{t("staff.login")}</th></tr></thead>
          <tbody>
            {(staff ?? []).map((s) => {
              const p = profiles?.find((x) => x.staff_id === s.id);
              const inv = invites?.find((x) => x.staff_id === s.id && !x.used_at && !x.revoked_at && new Date(x.expires_at) > new Date());
              return (
                <tr key={s.id}>
                  <td><Link href={`/staff/${s.id}`}>{s.staff_no}</Link></td>
                  <td>{s.full_name}{!s.is_active && <span className="badge warn"> {t("common.inactive")}</span>}</td>
                  <td>{s.title}</td>
                  <td>{s.department ? deptLabel(s.department) : ""}</td>
                  <td>{bmap.get(s.branch_id)}</td>
                  <td>{p ? <span className={`badge ${p.is_active ? "ok" : "warn"}`}>{t(`role.${p.role}` as never)}</span>
                    : inv ? <span className="badge">{t("staff.invite_pending")}</span> : <span className="muted small">{t("staff.no_login")}</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="card">
        <h2>{t("staff.add")}</h2>
        <form action={saveStaff}>
          <StaffFields t={t} branches={branches ?? []} titles={(staff ?? []).map((x) => x.title)} />
          <button className="btn" type="submit">{t("common.save")}</button>
        </form>
      </div>
    </Shell>
  );
}
