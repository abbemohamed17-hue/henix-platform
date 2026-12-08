import { redirect } from "next/navigation";
import { LangSwitch, Logo } from "@/components/Shell";
import { getLocale, getMe, getT } from "@/lib/session";
import { one, type SP } from "@/lib/flash";
import { demoLogin, login } from "./actions";
import { DEMO_ACCOUNTS, DEMO_DEPTS, demoEnabled } from "@/lib/demo";
import { Icon } from "@/components/Icon";

const CHAIN: [string, string, string][] = [
  ["scale", "Raw material in", "Weighed and accepted at the gate"],
  ["factory", "Feed made", "Recipes, batches and lot numbers"],
  ["truck", "Trucks out", "Loading sheet made for you"],
  ["store", "Sold", "Counter, WhatsApp link and web shop"],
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
  return (
    <>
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
        {demoEnabled() && (
          <div className="card">
            <h2>{t("login.demo_title")}</h2>
            <p className="muted small">{t("login.demo_hint")}</p>
            {DEMO_DEPTS.map((d) => (
              <div key={d.code} style={{ marginTop: 14 }}>
                <h3 style={{ margin: "0 0 2px" }}>{d.title}</h3>
                <p className="muted small" style={{ margin: 0 }}>{d.hint}</p>
                {DEMO_ACCOUNTS.filter((a) => a.dept === d.code).map((a) => (
                  <form key={a.key} action={demoLogin} style={{ marginTop: 8 }}>
                    <input type="hidden" name="who" value={a.key} />
                    <button className="btn block secondary" type="submit">{a.label}</button>
                  </form>
                ))}
              </div>
            ))}
          </div>
        )}
      </main>
      </div>
    </>
  );
}
