// Lets people install the app on a phone or computer (icon, name, full screen).
import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "White Box Platform",
    short_name: "White Box",
    description: "Business management platform for White Box Mobile Storage",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#2378b4",
    theme_color: "#2378b4",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      // Android may crop icons to a circle, so this one has extra margin.
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
