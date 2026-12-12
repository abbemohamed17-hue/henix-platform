"use client";
import { useState } from "react";
import { noteMessageSent } from "@/app/(app)/crm/actions";
import { waDigits } from "@/lib/phone";

type Msg = { key: string; label: string; text: string };

/** Pick a ready-written message, change words if needed, send on WhatsApp or SMS. The send is noted on the customer. */
export function CrmMessage({ customerId, phone, email, messages }: { customerId: string; phone: string | null; email?: string | null; messages: Msg[] }) {
  const [pick, setPick] = useState(messages[0]?.key ?? "");
  const [text, setText] = useState(messages[0]?.text ?? "");
  const [num, setNum] = useState(phone ?? "");
  const [sent, setSent] = useState("");
  const label = messages.find((m) => m.key === pick)?.label ?? "Message";
  const digits = waDigits(num);
  const choose = (m: Msg) => { setPick(m.key); setText(m.text); setSent(""); };
  const note = (via: "whatsapp" | "sms" | "email") => { setSent(via === "sms" ? "SMS opened" : via === "email" ? "Email opened" : "WhatsApp opened"); void noteMessageSent(customerId, via, label, text); };
  return (
    <div className="crm-message">
      <div className="row" style={{ gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
        {messages.map((m) => (
          <button key={m.key} type="button" className={`btn small ${pick === m.key ? "" : "secondary"}`} onClick={() => choose(m)}>{m.label}</button>
        ))}
      </div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} maxLength={900} style={{ width: "100%" }} aria-label="Message" />
      {!phone && (
        <div className="field" style={{ marginTop: 6 }}><label>WhatsApp number</label>
          <input inputMode="tel" placeholder="+252 61 ..." value={num} onChange={(e) => setNum(e.target.value)} /></div>
      )}
      <div className="row" style={{ gap: 6, marginTop: 8, flexWrap: "wrap" }}>
        <a className="btn wa" target="_blank" rel="noreferrer" href={`https://wa.me/${digits}?text=${encodeURIComponent(text)}`} onClick={() => note("whatsapp")}>Send on WhatsApp</a>
        {digits && <a className="btn secondary" href={`sms:+${digits}?body=${encodeURIComponent(text)}`} onClick={() => note("sms")}>Send SMS</a>}
        {email && <a className="btn secondary" href={`mailto:${email}?subject=${encodeURIComponent(`Henix: ${label}`)}&body=${encodeURIComponent(text)}`} onClick={() => note("email")}>Send email</a>}
        {sent && <span className="small muted">✓ {sent}, noted on the customer</span>}
      </div>
    </div>
  );
}
