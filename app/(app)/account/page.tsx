import { Flash, Shell } from "@/components/Shell";
import type { SP } from "@/lib/flash";
import { googleEnabled } from "@/lib/google";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { changePassword, connectGoogle, disconnectGoogle, saveMyDetails, saveMyLanguage } from "./actions";
import { LOCALES, LOCALE_NAMES } from "@/lib/i18n";
import { PasswordInput } from "@/components/PasswordInput";

// "My account": how this person logs in. Open to every role.
export default async function AccountPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx();
  const sp = await searchParams;
  const sb = await supabaseServer();
  const { data } = await sb.auth.getUserIdentities();
  const google = (data?.identities ?? []).find((i) => i.provider === "google");
  const googleEmail = (google?.identity_data?.email as string | undefined) ?? null;
  const { data: staff } = c.me.staff_id
    ? await sb.from("staff").select("title, staff_no").eq("id", c.me.staff_id).maybeSingle()
    : { data: null };
  return (
    <Shell ctx={c} title={c.t("account.title")} back="/">
      <Flash sp={sp} />
      <div className="card" id="language">
        <h2>{c.t("account.lang_title")}</h2>
        <p className="muted">{c.t("account.lang_help")}</p>
        <form action={saveMyLanguage}>
          <div className="lang-picker" role="radiogroup" aria-label={c.t("account.lang_title")}>
            {LOCALES.map((l) => (
              <label key={l}><input type="radio" name="locale" value={l} defaultChecked={l === c.locale} /> {LOCALE_NAMES[l]}</label>
            ))}
          </div>
          <button className="btn" type="submit">{c.t("common.save")}</button>
        </form>
      </div>
      <div className="card">
        <h2>Name and job title</h2>
        <form action={saveMyDetails} className="grid2">
          <div className="field"><label htmlFor="fn">Your name</label><input id="fn" name="full_name" defaultValue={c.me.full_name} required maxLength={120} /></div>
          <div className="field"><label htmlFor="ti">Job title</label><input id="ti" name="title" defaultValue={staff?.title ?? ""} maxLength={120} placeholder="e.g. Production manager" /></div>
          <button className="btn" type="submit">Save</button>
        </form>
        <p className="muted small">Role: {c.t(`role.${c.me.role}` as never)}{staff?.staff_no ? ` · Staff no. ${staff.staff_no}` : ""}. Only the owner changes roles.</p>
      </div>
      <div className="card">
        <h2>Phone number and password</h2>
        <p className="muted">This is your main way in. It always keeps working.</p>
        <form action={changePassword} className="grid2">
          <div className="field"><label htmlFor="cur">Current password</label><PasswordInput id="cur" name="current" autoComplete="current-password" required /></div>
          <div className="field"><label htmlFor="np">New password (at least 8 characters)</label><PasswordInput id="np" name="password" autoComplete="new-password" minLength={8} required /></div>
          <div className="field"><label htmlFor="np2">New password again</label><PasswordInput id="np2" name="password2" autoComplete="new-password" minLength={8} required /></div>
          <button className="btn" type="submit">Change password</button>
        </form>
      </div>
      <div className="card">
        <h2>Log in with Google</h2>
        {!googleEnabled() ? (
          <p className="muted">Google login is not switched on yet.</p>
        ) : google ? (
          <>
            <p>Connected to <b>{googleEmail ?? "your Google account"}</b>. You can tap “Log in with Google” on the login page.</p>
            <form action={disconnectGoogle}><button className="btn secondary" type="submit">Remove Google</button></form>
          </>
        ) : (
          <>
            <p className="muted">Connect your Google account once. After that you can log in with one tap, without typing your password. Only you can connect it, while you are logged in.</p>
            <form action={connectGoogle}><button className="btn" type="submit">Connect Google</button></form>
          </>
        )}
      </div>
    </Shell>
  );
}
