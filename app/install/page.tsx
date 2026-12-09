import Link from "next/link";
import type { Metadata } from "next";
import { Logo } from "@/components/Shell";
import { InstallHelp } from "@/components/InstallApp";

export const metadata: Metadata = { title: "Install Henix on your phone" };

// Public page staff can be sent on WhatsApp: henix-platform.vercel.app/install
export default function InstallPage() {
  return (
    <main className="install-page">
      <div className="card">
        <div className="install-head">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/icon-192.png" alt="" width={64} height={64} />
          <div><Logo /><h1>Install Henix on your phone</h1></div>
        </div>
        <p>Put Henix on your home screen. It opens like an app, full screen, with your own login. No app store needed.</p>
        <InstallHelp />
        <details className="install-more">
          <summary>Steps for other phones</summary>
          <h3>iPhone (Safari)</h3>
          <ol className="install-steps"><li>Open this page in <b>Safari</b>.</li><li>Tap <b>Share</b> ⬆️, then <b>Add to Home Screen</b>.</li><li>Tap <b>Add</b>.</li></ol>
          <h3>Android (Chrome)</h3>
          <ol className="install-steps"><li>Open this page in <b>Chrome</b>.</li><li>Tap <b>⋮</b>, then <b>Install app</b> or <b>Add to Home screen</b>.</li><li>Tap <b>Install</b>.</li></ol>
          <h3>Office PC (Chrome or Edge)</h3>
          <ol className="install-steps"><li>Click the install icon ⊕ at the right of the address bar.</li><li>Click <b>Install</b>. Henix gets its own window and a desktop icon.</li></ol>
        </details>
        <Link className="btn block secondary" href="/">Open Henix</Link>
      </div>
    </main>
  );
}
