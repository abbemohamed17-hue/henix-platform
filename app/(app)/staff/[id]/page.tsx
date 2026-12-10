import { appUrl } from "@/lib/format";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { Flash, Shell } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { waLink } from "@/lib/phone";
import { LoggedLink } from "@/components/LoggedLink";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { resetPassword, saveStaff, sendInvite, setActive } from "../actions";
import { StaffFields } from "../fields";

export default async function StaffDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "hr"] });
  const { t } = c;
  const { id } = await params;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const [{ data: s }, { data: branches }, { data: profile }] = await Promise.all([
    sb.from("staff").select("*").eq("id", id).maybeSingle(),
    sb.from("branches").select("id, code, name").order("code"),
    sb.from("profiles").select("id, role, is_active").eq("staff_id", id).maybeSingle(),
  ]);
  const { data: others } = await sb.from("staff").select("title");
  if (!s) notFound();
  const token = one(sp.invite);
  let newPassword = "";
  try {
    const raw = (await cookies()).get("pw_reset")?.value;
    const v = raw ? JSON.parse(raw) : null;
    if (c.me.role === "owner" && v?.staffId === id && typeof v.password === "string") newPassword = v.password;
  } catch { /* ignore a broken cookie */ }
  const inviteUrl = token ? `${appUrl()}/invite/${token}` : "";
  return (
    <Shell ctx={c} title={`${s.staff_no} · ${s.full_name}`} back="/staff">
      <Flash sp={sp} />
      {token && (
        <div className="card">
          <p className="small" style={{ wordBreak: "break-all" }}>{inviteUrl}</p>
          <LoggedLink className="btn wa" what="WhatsApp: staff invite link" href={waLink(s.phone, t("staff.invite_message", { name: s.full_name, url: inviteUrl }))}>
            {t("common.send_whatsapp")}
          </LoggedLink>
        </div>
      )}
      <div className="card">
        <form action={saveStaff}>
          <input type="hidden" name="id" value={s.id} />
          <StaffFields t={t} branches={branches ?? []} s={s} titles={(others ?? []).map((x) => x.title)} />
          <label className="check"><input type="checkbox" name="is_active" defaultChecked={s.is_active} /> {t("common.active")}</label>
          <button className="btn" type="submit">{t("common.save")}</button>
        </form>
      </div>
      <p><a className="btn secondary small" href={`/hr/staff/${s.id}`}>HR record: leave, shifts, pay, documents</a></p>
      {c.me.role === "owner" && <div className="card">
        <h2>{t("staff.login")}</h2>
        {profile ? (
          <form action={setActive} className="row">
            <span className={`badge ${profile.is_active ? "ok" : "warn"}`}>{t(`role.${profile.role}` as never)} · {profile.is_active ? t("common.active") : t("common.inactive")}</span>
            <input type="hidden" name="profile_id" value={profile.id} />
            <input type="hidden" name="active" value={profile.is_active ? "0" : "1"} />
            <input type="hidden" name="back" value={`/staff/${s.id}`} />
            {profile.id !== c.me.id && <button className="btn secondary small" type="submit">{profile.is_active ? t("users.deactivate") : t("users.activate")}</button>}
          </form>
        ) : null}
        {profile && profile.id !== c.me.id && (
          <div style={{ marginTop: 12 }}>
            {newPassword ? (
              <>
                <p className="small">{t("staff.reset_shown")}</p>
                <p style={{ fontSize: "1.4rem", fontWeight: 700, letterSpacing: ".03em", userSelect: "all" }}>{newPassword}</p>
                {s.phone && (
                  <LoggedLink className="btn wa" what="WhatsApp: new password to staff" href={waLink(s.phone, t("staff.reset_message", { name: s.full_name, password: newPassword, url: appUrl() }))}>
                    {t("common.send_whatsapp")}
                  </LoggedLink>
                )}
              </>
            ) : (
              <form action={resetPassword}>
                <p className="small">{t("staff.reset_help")}</p>
                <input type="hidden" name="staff_id" value={s.id} />
                <button className="btn secondary small" type="submit">{t("staff.reset_password")}</button>
              </form>
            )}
          </div>
        )}
        {profile ? null : (
          <form action={sendInvite} className="row">
            <input type="hidden" name="staff_id" value={s.id} />
            <div style={{ minWidth: 200 }}>
              <label>{t("staff.invite_role")}</label>
              <select name="role" defaultValue="sales_clerk">
                <option value="sales_clerk">{t("role.sales_clerk")}</option>
                <option value="storekeeper">{t("role.storekeeper")}</option>
                <option value="gate_clerk">{t("role.gate_clerk")}</option>
                <option value="production_operator">{t("role.production_operator")}</option>
                <option value="hr">{t("role.hr")}</option>
                <option value="mechanic">{t("role.mechanic")}</option>
                <option value="owner">{t("role.owner")}</option>
              </select>
            </div>
            <button className="btn accent" type="submit" style={{ alignSelf: "flex-end" }}>{t("staff.send_invite")}</button>
          </form>
        )}
      </div>}
    </Shell>
  );
}
