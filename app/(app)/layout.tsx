import type { Metadata } from "next";
import { getMe } from "@/lib/session";

// Staff screens carry the name of the login's company in the browser tab and on the home screen.
export async function generateMetadata(): Promise<Metadata> {
  const me = await getMe();
  const name = me?.company.short_name ?? "Henix";
  return { title: name, appleWebApp: { capable: true, title: name, statusBarStyle: "default" } };
}

export default function StaffLayout({ children }: { children: React.ReactNode }) {
  return children;
}
