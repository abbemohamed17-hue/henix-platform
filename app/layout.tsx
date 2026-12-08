import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { ServiceWorker } from "@/components/ServiceWorker";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = {
  title: "Henix",
  description: "Henix Feeds: stock, sales and money",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Henix", statusBarStyle: "default" },
};
export const viewport: Viewport = { themeColor: "#1F5132", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body>{children}<ServiceWorker /></body>
    </html>
  );
}
