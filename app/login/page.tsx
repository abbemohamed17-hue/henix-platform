import { redirect } from "next/navigation";
import { LangSwitch, Logo } from "@/components/Shell";
import { getLocale, getMe, getT } from "@/lib/session";
import { one, type SP } from "@/lib/flash";
import { demoLogin, googleLogin, login } from "./actions";
import { googleEnabled } from "@/lib/google";
import { demoAccounts, demoDepts, demoEnabled, demoMode } from "@/lib/demo";
import { Icon } from "@/components/Icon";
import { PasswordInput } from "@/components/PasswordInput";
import { InstallCard } from "@/components/InstallApp";
import { ForgetPages } from "@/components/offline/ForgetPages";

const CHAIN: [string, string, string][] = [
  ["scale", "Raw material in", "Weighed and accepted at the gate"],
  ["factory", "Feed made", "Recipes, batches and lot numbers"],
  ["truck", "Trucks out", "Loading sheet made for you"],
  ["store", "Sold", "Sale, WhatsApp link and web shop"],
  ["cash", "Money in", "Invoices, payments, what is owed"],
];
const FOR: [string, string, string][] = [
  ["factory", "For the mill", "Intake, raw store, production, machines, safety and the morning board"],
  ["store", "For the sales branch", "Stock from each truck, orders, the till, dispatch and invoices"],
  ["shield", "For the owner", "Every branch on one screen. Each person sees only their job"],
];

export default async function LoginPage({ searchParams }: { searchParams: SP }) {
  if (await getMe()) redirect("/");
  const [t, locale, sp] = [await getT(), await getLocale(), await searchParams];
  // one-tap demo logins; on the demo site (DEMO_MODE=1) they come first
  const demo = demoEnabled() ? (
    <div className="card">
      <h2>{t("login.demo_title")}</h2>
      <p className="muted small">{t("login.demo_hint")}</p>
      {demoMode() && <p className="muted small">{t("demo.site_hint")}</p>}
      {demoDepts().map((d) => (
        <div key={d.code} style={{ marginTop: 14 }}>
          <h3 style={{ margin: "0 0 2px" }}>{d.title}</h3>
          <p className="muted small" style={{ margin: 0 }}>{d.hint}</p>
          {(demoAccounts() as readonly { key: string; label: string; dept: string }[]).filter((a) => a.dept === d.code).map((a) => (
            <form key={a.key} action={demoLogin} style={{ marginTop: 8 }}>
              <input type="hidden" name="who" value={a.key} />
              <button className="btn block secondary" type="submit">{a.label}</button>
            </form>
          ))}
        </div>
      ))}
    </div>
  ) : null;
  return (
    <>
      <ForgetPages />
      <div className="auth">
      <section className="auth-hero">
        <div className="auth-brand"><Logo /><LangSwitch locale={locale} t={t} /></div>
        <p className="eyebrow">Henix business system</p>
        <h1>From the mill to the customer. Every bag counted, every sale paid.</h1>
        <p>One system for Henix Group: the feed mill in Nairobi, the sales branch in Mogadishu, and every branch that comes next. On the office PC and on every phone.</p>
        <ol className="auth-chain" aria-label="How Henix works">
          {CHAIN.map(([icon, title, note]) => (
            <li key={title}><span><Icon name={icon} size={18} /></span><b>{title}</b><small>{note}</small></li>
          ))}
        </ol>
        <div className="auth-cards">
          {FOR.map(([icon, title, note]) => (
            <div key={title} className="auth-card"><Icon name={icon} size={20} /><b>{title}</b><small>{note}</small></div>
          ))}
        </div>
      </section>
      <main className="auth-form">
        {demoMode() && demo}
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
              <PasswordInput id="pw" name="password" autoComplete="current-password" required />
            </div>
            <button className="btn block" type="submit">{t("login.submit")}</button>
          </form>
          {googleEnabled() && (
            <form action={googleLogin} style={{ marginTop: 12 }}>
              <button className="btn block secondary google-btn" type="submit">
                <svg aria-hidden width="18" height="18" viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
                {t("login.google")}
              </button>
              <p className="muted small" style={{ marginTop: 6 }}>{t("login.google_hint")}</p>
            </form>
          )}
        </div>
        <InstallCard />
        {!demoMode() && demo}
      </main>
      </div>
    </>
  );
}
