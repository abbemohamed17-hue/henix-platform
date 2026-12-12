import type { MetadataRoute } from "next";
import { appUrl } from "@/lib/format";

// Search engines may read the public website and the web shop; the staff app stays out.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: ["/feeds", "/shop/"], disallow: ["/"] }],
    sitemap: `${appUrl()}/sitemap.xml`,
  };
}
