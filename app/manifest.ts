import type { MetadataRoute } from "next";

// What a phone needs to install Henix as an app: PNG icons (Android asks for 192 and 512,
// plus a maskable one so the round icon is not cut), standalone display and a start page.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/", name: "Henix", short_name: "Henix", description: "Henix Feeds: stock, sales and money",
    start_url: "/", scope: "/", display: "standalone", orientation: "portrait", lang: "en",
    background_color: "#F6F4EE", theme_color: "#1F5132", categories: ["business", "productivity"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
    shortcuts: [
      { name: "New sale", url: "/counter", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Stock", url: "/stock", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Orders", url: "/orders", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
