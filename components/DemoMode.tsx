"use client";
import { useEffect, useState } from "react";
import { isSendLink } from "@/lib/demo-site";

/**
 * Demo site only (DEMO_MODE=1): a thin banner on every page, and no real message ever leaves.
 * Clicks on WhatsApp and email links (wa.me, mailto:) and the phone's share sheet open a notice
 * instead. Rendered by the root layout only when the switch is on.
 */
export function DemoMode({ banner, notice, ok }: { banner: string; notice: string; ok: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (a && isSendLink(a.getAttribute("href"))) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setOpen(true);
      }
    };
    document.addEventListener("click", onClick, true);
    const share = (navigator as { share?: unknown }).share;
    if (share) {
      Object.defineProperty(navigator, "share", { configurable: true, value: async () => { setOpen(true); } });
    }
    return () => {
      document.removeEventListener("click", onClick, true);
      if (share) Object.defineProperty(navigator, "share", { configurable: true, value: share });
    };
  }, []);
  return (
    <>
      <div className="demo-banner" role="note">{banner}</div>
      {open && (
        <div className="demo-dialog" role="dialog" aria-modal="true" aria-label={banner} onClick={() => setOpen(false)}>
          <div className="card" onClick={(e) => e.stopPropagation()}>
            <p>{notice}</p>
            <button type="button" className="btn block" autoFocus onClick={() => setOpen(false)}>{ok}</button>
          </div>
        </div>
      )}
    </>
  );
}
