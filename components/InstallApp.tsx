"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { installKind, type InstallKind } from "@/lib/install";

type PromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

// Chrome fires beforeinstallprompt once, often before React has mounted: keep it at module level.
let saved: PromptEvent | null = null;
const listeners = new Set<() => void>();
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); saved = e as PromptEvent; listeners.forEach((f) => f()); });
  window.addEventListener("appinstalled", () => { saved = null; listeners.forEach((f) => f()); });
}

function useInstall() {
  const [kind, setKind] = useState<InstallKind | null>(null);
  const [canPrompt, setCanPrompt] = useState(false);
  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
    setKind(installKind(navigator.userAgent, standalone));
    const sync = () => setCanPrompt(!!saved);
    const onInstalled = () => setKind("installed");
    sync();
    listeners.add(sync);
    window.addEventListener("appinstalled", onInstalled);
    return () => { listeners.delete(sync); window.removeEventListener("appinstalled", onInstalled); };
  }, []);
  const install = async () => {
    if (!saved) return;
    await saved.prompt();
    const { outcome } = await saved.userChoice;
    if (outcome === "accepted") setKind("installed");
    saved = null;
    setCanPrompt(false);
  };
  return { kind, canPrompt, install };
}

/** Small "Install app" link for the side menu. Hidden once the app runs installed. */
export function InstallLink({ className }: { className?: string }) {
  const { kind, canPrompt, install } = useInstall();
  if (!kind || kind === "installed") return null;
  if (canPrompt) return <button type="button" className={className} onClick={install}>📲 Install the app</button>;
  return <Link href="/install" className={className}>📲 Install the app</Link>;
}

/** The full install help: one button where the browser allows it, otherwise the steps for this phone. */
export function InstallHelp({ compact }: { compact?: boolean }) {
  const { kind, canPrompt, install } = useInstall();
  if (!kind) return null;
  if (kind === "installed") return <div className="notice ok" role="status">✓ Henix is installed on this device. Open it from the home screen.</div>;
  return (
    <div className="install-help">
      {canPrompt && <button type="button" className="btn block" onClick={install}>📲 Install the Henix app</button>}
      {!canPrompt && kind === "ios" && (
        <ol className="install-steps">
          <li>Tap the <b>Share</b> button <span aria-hidden>⬆️</span> at the bottom of Safari.</li>
          <li>Scroll down and tap <b>Add to Home Screen</b> <span aria-hidden>➕</span>.</li>
          <li>Tap <b>Add</b>. The green Henix icon is now on your home screen.</li>
        </ol>
      )}
      {!canPrompt && kind === "ios-other" && (
        <p>Open <b>henix-platform.vercel.app</b> in <b>Safari</b>, then tap Share <span aria-hidden>⬆️</span> and <b>Add to Home Screen</b>.</p>
      )}
      {!canPrompt && kind === "android" && (
        <ol className="install-steps">
          <li>Open this page in <b>Chrome</b>.</li>
          <li>Tap the menu <b>⋮</b> at the top right.</li>
          <li>Tap <b>Install app</b> (or <b>Add to Home screen</b>), then <b>Install</b>.</li>
        </ol>
      )}
      {!canPrompt && kind === "desktop" && (
        <p>In Chrome or Edge, click the install icon <span aria-hidden>⊕</span> at the right end of the address bar, then <b>Install</b>.</p>
      )}
      {!compact && <p className="muted small">The app opens full screen like any other app. It always shows live figures: nothing is stored on the phone, so you need internet.</p>}
    </div>
  );
}

/** Card for the login page. Not shown when Henix already runs as an installed app. */
export function InstallCard() {
  const { kind } = useInstall();
  if (!kind || kind === "installed") return null;
  return <div className="card"><h2>📲 Get the app on your phone</h2><InstallHelp compact /></div>;
}
