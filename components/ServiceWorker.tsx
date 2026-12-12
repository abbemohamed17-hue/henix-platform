"use client";
import { useEffect } from "react";

// Registers public/sw.js, which only shows an offline page when there is no connection.
export function ServiceWorker() {
  useEffect(() => {
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);
  return null;
}
