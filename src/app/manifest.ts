import type { MetadataRoute } from "next";

/**
 * Name and icons for a home-screen shortcut (the tablets at the tills). No `display`, so the
 * shortcut opens in the browser as before.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Huerta",
    short_name: "Huerta",
    start_url: "/",
    background_color: "#f4f4f5",
    theme_color: "#f4f4f5",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/icons/huerta-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/huerta-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
