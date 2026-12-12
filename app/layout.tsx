import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { ServiceWorker } from "@/components/ServiceWorker";
import { DemoMode } from "@/components/DemoMode";
import { en } from "@/lib/i18n/dict";
import { demoMode } from "@/lib/demo";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = {
  title: "Henix",
  description: "Henix Feeds: stock, sales and money",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Henix", statusBarStyle: "default" },
  icons: { icon: [{ url: "/icon.svg", type: "image/svg+xml" }, { url: "/icons/icon-192.png", sizes: "192x192" }], apple: "/icons/apple-touch-icon.png" },
};
export const viewport: Viewport = { themeColor: "#1F5132", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body>
        {/* the separate demo site only; with DEMO_MODE unset nothing is rendered */}
        {demoMode() && <DemoMode banner={en["demo.banner"]} notice={en["demo.no_send"]} ok={en["demo.ok"]} />}
        {children}<ServiceWorker />
      </body>
    </html>
  );
}
