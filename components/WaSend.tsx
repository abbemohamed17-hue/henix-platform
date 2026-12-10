"use client";
import { useEffect, useState } from "react";
import { waDigits } from "@/lib/phone";
import { logShare } from "@/app/actions/activity";

/** Send a text on WhatsApp to any number, or leave the number empty and pick the chat inside WhatsApp. */
export function WaSend({ text, phone, label = "Send on WhatsApp" }: { text: string; phone?: string | null; label?: string }) {
  const [num, setNum] = useState(phone ?? "");
  const digits = waDigits(num);
  const href = `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
  const [canShare, setCanShare] = useState(false);
  // oxlint-disable-next-line react/set-state-in-effect -- navigator exists only after hydration
  useEffect(() => setCanShare("share" in navigator), []);
  return (
    <div className="wa-send">
      <div className="field" style={{ marginBottom: 8 }}>
        <label>WhatsApp number (any number, or leave empty to pick a chat)</label>
        <input inputMode="tel" placeholder="+252 61 ..." value={num} onChange={(e) => setNum(e.target.value)} />
      </div>
      <div className="row">
        <a className="btn wa" target="_blank" rel="noreferrer" href={href} onClick={() => { void logShare(`WhatsApp: ${label}`, location.pathname); }}>{label}</a>
        {canShare && (
          <button type="button" className="btn secondary" onClick={() => { navigator.share({ text }).catch(() => {}); void logShare(`Share: ${label}`, location.pathname); }}>Share…</button>
        )}
      </div>
    </div>
  );
}
