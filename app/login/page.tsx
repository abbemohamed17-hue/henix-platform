import { redirect } from "next/navigation";
import { LangSwitch, Logo } from "@/components/Shell";
import { getLocale, getMe, getT } from "@/lib/session";
import { one, type SP } from "@/lib/flash";
import { login } from "./actions";

export default async function LoginPage({ searchParams }: { searchParams: SP }) {
  if (await getMe()) redirect("/");
  const [t, locale, sp] = [await getT(), await getLocale(), await searchParams];
  return (
    <>
      <header className="header">
        <div className="header-row"><Logo /><LangSwitch locale={locale} t={t} /></div>
      </header>
      <main style={{ maxWidth: 420 }}>
        <div className="card">
          <h1>{t("login.title")}</h1>
          {one(sp.err) && <div className="notice warn">{one(sp.err)}</div>}
          <form action={login}>
            <div className="field">
              <label htmlFor="id">{t("login.phone_or_email")}</label>
              <input id="id" name="id" inputMode="tel" autoComplete="username" required />
            </div>
            <div className="field">
              <label htmlFor="pw">{t("login.password")}</label>
              <input id="pw" name="password" type="password" autoComplete="current-password" required />
            </div>
            <button className="btn block" type="submit">{t("login.submit")}</button>
          </form>
        </div>
      </main>
    </>
  );
}
