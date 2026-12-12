"use client";
import { useEffect } from "react";
import { PAGES_CACHE } from "@/lib/offline-client";

/** On the login page: delete the phone's copy of the counter screen (the last person's customers
 *  and prices). The saved sales stay: each belongs to its own login and waits for it. */
export function ForgetPages() {
  useEffect(() => {
    if (typeof caches !== "undefined") caches.delete(PAGES_CACHE).catch(() => {});
    navigator.serviceWorker?.controller?.postMessage("forget-pages");
  }, []);
  return null;
}
