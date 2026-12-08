"use client";
import { useEffect } from "react";

/** Shown when a page fails. Plain words, a way forward, and no technical details. */
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error("page error", error.digest ?? ""); }, [error]);
  const offline = typeof navigator !== "undefined" && !navigator.onLine;
  return (
    <main style={{ maxWidth: 480, margin: "10vh auto", padding: 16 }}>
      <div className="card">
        <h1>{offline ? "No connection" : "Something went wrong"}</h1>
        <p>{offline
          ? "Your phone is offline. Nothing was lost: try again when you have network."
          : "This page could not be shown. Nothing was saved twice. Try again, or go back to the start."}</p>
        {error.digest && <p className="small muted">Error code for support: {error.digest}</p>}
        <div className="row" style={{ gap: 8 }}>
          <button className="btn accent" onClick={() => reset()}>Try again</button>
          {/* oxlint-disable-next-line nextjs/no-html-link-for-pages -- a full reload is the point after an error */}
          <a className="btn secondary" href="/">Go to start</a>
        </div>
      </div>
    </main>
  );
}
