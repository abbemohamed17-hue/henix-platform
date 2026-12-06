import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Henix", short_name: "Henix", start_url: "/", display: "standalone",
    background_color: "#F6F4EE", theme_color: "#1F5132",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
