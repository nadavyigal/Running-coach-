import type { MetadataRoute } from "next"

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "CoachRunner",
    short_name: "CoachRunner",
    description: "Your personal AI running coach for training plans, tracking, and motivation",
    start_url: "/",
    display: "standalone",
    background_color: "#E03068",
    theme_color: "#E03068",
    orientation: "portrait",
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
      },
      {
        src: "/icon-512-maskable.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    categories: ["health", "fitness", "sports"],
  }
}
