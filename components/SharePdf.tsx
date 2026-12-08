"use client";
import { useEffect, useState } from "react";

/** Shares the PDF file itself (not a link) through the phone's share sheet, so WhatsApp gets a
 *  document the customer opens with one tap. Phones without file sharing download the PDF instead. */
export function SharePdf({ url, filename, text, label = "Send PDF on WhatsApp" }: { url: string; filename: string; text?: string; label?: string }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [canFiles, setCanFiles] = useState(false);
  // oxlint-disable-next-line react/set-state-in-effect -- navigator exists only after hydration
  useEffect(() => setCanFiles(typeof navigator.canShare === "function"), []);

  async function go() {
    setBusy(true); setMsg("");
    try {
      const r = await fetch(url, { credentials: "same-origin" });
      if (!r.ok) throw new Error(String(r.status));
      const file = new File([await r.blob()], `${filename}.pdf`, { type: "application/pdf" });
      if (canFiles && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], text }).catch((e) => { if (e?.name !== "AbortError") throw e; });
      } else {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(file); a.download = file.name; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
        setMsg("Saved as PDF. Attach it in WhatsApp with the paperclip.");
      }
    } catch {
      setMsg("Could not make the PDF. Try again.");
    } finally { setBusy(false); }
  }

  return (
    <div>
      <button type="button" className="btn wa" disabled={busy} onClick={go}>{busy ? "Making PDF…" : label}</button>
      {msg && <div className="small muted" style={{ marginTop: 6 }}>{msg}</div>}
    </div>
  );
}
