import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Vayu Trading Journal",
    short_name: "Vayu",
    start_url: "/",
    display: "standalone",
    icons: [
      { src: "/vayu-icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/vayu-icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
