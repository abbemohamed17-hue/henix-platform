"use client";
import { useActionState } from "react";
import { waLink } from "@/lib/phone";
import { joinShop, type JoinState } from "./actions";

export function JoinForm({ code, branch, whatsapp, company = "Henix" }: { code: string; branch: string; whatsapp: string | null; company?: string }) {
  const [state, action, pending] = useActionState<JoinState, FormData>(joinShop, {});
  if (state.known) {
    const text = `Hello ${company} ${branch}, I am ${state.known.name} (${state.known.phone}). Please send me my ${company} customer page.`;
    return (
      <div className="card">
        <div className="notice ok">You are already a {company} customer with this number. For your safety we send your page link only to your own WhatsApp.</div>
        {whatsapp
          ? <a className="btn wa block" target="_blank" rel="noreferrer" href={waLink(whatsapp, text)}>Ask for my page on WhatsApp</a>
          : <p className="small">{company} will send the link to your WhatsApp soon.</p>}
      </div>
    );
  }
  return (
    <form action={action} className="card">
      <input type="hidden" name="code" value={code} />
      <input type="text" name="website" tabIndex={-1} autoComplete="off" style={{ display: "none" }} aria-hidden="true" />
      <div className="field"><label>Your name or farm name</label><input name="name" required maxLength={80} autoComplete="name" /></div>
      <div className="field"><label>Your WhatsApp number</label><input name="phone" required inputMode="tel" maxLength={20} placeholder="+252 61 ..." autoComplete="tel" /></div>
      <div className="field"><label>Area (optional)</label><input name="location" maxLength={120} placeholder="District or town" /></div>
      {state.error && <div className="notice warn">{state.error}</div>}
      <button className="btn accent block" type="submit" disabled={pending}>{pending ? "Creating…" : "Create my page"}</button>
      <p className="small muted" style={{ marginTop: 8 }}>We only use your number to confirm your orders.</p>
    </form>
  );
}
