import type { MetadataRoute } from "next";
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "CampusFound", short_name: "CampusFound", description: "Get your lost things back from the campus desk.",
    start_url: "/student", scope: "/", display: "standalone", background_color: "#e9ebf5", theme_color: "#e9ebf5",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
