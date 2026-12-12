"use client";
import { useActionState } from "react";
import { sendContact, type ContactState } from "@/app/actions/contact";

/** Contact form for the public website and web shop. Lands in the branch inbox. */
export function ContactForm({ code }: { code: string }) {
  const [state, action, pending] = useActionState<ContactState, FormData>(sendContact, {});
  if (state.ok) return <div className="notice ok" role="status">{state.ok}</div>;
  return (
    <form action={action} className="contact-form">
      <input type="hidden" name="code" value={code} />
      {/* bots fill this; people never see it */}
      <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: "absolute", left: "-9999px" }} />
      <div className="form-grid">
        <div className="field"><label>Your name</label><input name="name" required maxLength={80} autoComplete="name" /></div>
        <div className="field"><label>WhatsApp / phone</label><input name="phone" inputMode="tel" maxLength={30} autoComplete="tel" placeholder="+252 61 ..." /></div>
        <div className="field"><label>Email (if no WhatsApp)</label><input name="email" type="email" maxLength={200} autoComplete="email" /></div>
        <div className="field"><label>About</label>
          <select name="topic" defaultValue="price">
            <option value="price">Price or a big order</option>
            <option value="delivery">Delivery</option>
            <option value="support">A problem or complaint</option>
            <option value="other">Something else</option>
          </select></div>
      </div>
      <div className="field"><label>Your message</label><textarea name="message" required maxLength={2000} rows={4} /></div>
      {state.error && <div className="notice warn" role="alert">{state.error}</div>}
      <button className="btn accent" type="submit" disabled={pending}>{pending ? "Sending…" : "Send message"}</button>
    </form>
  );
}
