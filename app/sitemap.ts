import type { MetadataRoute } from "next";
import { appUrl } from "@/lib/format";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${appUrl()}/feeds`, changeFrequency: "weekly", priority: 1 },
    { url: `${appUrl()}/shop/mog`, changeFrequency: "daily", priority: 0.9 },
  ];
}
