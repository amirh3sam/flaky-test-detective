import type { MetadataRoute } from "next";

// Colours are the light theme's --bg and --accent (globals.css); dark mode only changes the
// browser bar, through the theme-color meta tags in layout.tsx.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Flaky Test Detective",
    short_name: "Flaky Detective",
    description: "Find flaky tests from your CI reports, right in your browser.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f4f2ec",
    theme_color: "#f4f2ec",
    icons: [
      { src: "/icons/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
