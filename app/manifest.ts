import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/app",
    name: "Visibility Studio",
    short_name: "Visibility",
    description:
      "Turn any local-business niche into a scored prospect list with ready-to-send outreach — mobile & offline ready.",
    start_url: "/app",
    scope: "/",
    display: "standalone",
    orientation: "portrait-primary",
    background_color: "#08090f",
    theme_color: "#08090f",
    categories: ["business", "productivity", "marketing"],
    icons: [
      {
        src: "/pwa/icon-192",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/pwa/icon-512",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/pwa/icon-maskable",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    shortcuts: [
      {
        name: "Overview",
        short_name: "Overview",
        url: "/app",
      },
      {
        name: "Audits",
        short_name: "Audits",
        url: "/app/audits",
      },
      {
        name: "New Audit",
        short_name: "New Audit",
        url: "/app/audits?new=1",
      },
      {
        name: "Offline Cockpit",
        short_name: "Offline",
        url: "/offline",
      },
    ],
  };
}
