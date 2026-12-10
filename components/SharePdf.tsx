"use client";
import { useEffect, useRef, useState } from "react";
import { logShare } from "@/app/actions/activity";

/** Shares the PDF file itself (not a link) through the phone's share sheet, so WhatsApp gets a
 *  document the customer opens with one tap. The PDF is fetched when the page opens: iPhone
 *  (Safari) only allows the share sheet directly inside the tap, not after waiting for a download.
 *  Phones without file sharing get the PDF opened instead. */
export function SharePdf({ url, filename, text, label = "Send PDF on WhatsApp" }: { url: string; filename: string; text?: string; label?: string }) {
  const file = useRef<File | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    let live = true;
    fetch(url, { credentials: "same-origin" })
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.blob(); })
      .then((b) => { if (!live) return; file.current = new File([b], `${filename}.pdf`, { type: "application/pdf" }); setState("ready"); })
      .catch(() => live && setState("error"));
    return () => { live = false; };
  }, [url, filename]);

  function go() {
    setMsg("");
    const f = file.current;
    if (!f) return;
    if (typeof navigator.canShare === "function" && navigator.canShare({ files: [f] })) {
      // called straight from the tap, with no await before it (required on iPhone)
      navigator.share({ files: [f], ...(text ? { text } : {}) }).catch((e) => {
        if (e?.name !== "AbortError") setMsg("Sharing did not start. Use Open PDF, then the share button in the PDF.");
      });
      void logShare(`PDF: ${filename}`, location.pathname);
      return;
    }
    window.open(URL.createObjectURL(f), "_blank");
    void logShare(`PDF opened: ${filename}`, location.pathname);
    setMsg("PDF opened. Use the share button there to send it on WhatsApp.");
  }

  return (
    <div>
      <button type="button" className="btn wa" disabled={state !== "ready"} onClick={go}>
        {state === "loading" ? "Preparing PDF…" : state === "error" ? "PDF not available" : label}
      </button>
      {state === "error" && <div className="small muted" style={{ marginTop: 6 }}>Could not load the PDF. Reload the page.</div>}
      {msg && <div className="small muted" style={{ marginTop: 6 }}>{msg}</div>}
    </div>
  );
}
