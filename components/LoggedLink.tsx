"use client";
import type { ReactNode } from "react";
import { logShare } from "@/app/actions/activity";

/** A plain link (WhatsApp, share) that also records the tap in the activity log. Looks and works like <a>. */
export function LoggedLink({ href, what, className, children }: { href: string; what: string; className?: string; children: ReactNode }) {
  return (
    <a className={className} href={href} target="_blank" rel="noreferrer" onClick={() => { void logShare(what, location.pathname); }}>
      {children}
    </a>
  );
}
