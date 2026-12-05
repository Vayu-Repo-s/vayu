import type { NextConfig } from "next";

const nextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // The workspace used to live at /harness; keep old links, installed apps and push
  // notifications working. Next keeps the query string on a redirect.
  async redirects() {
    return [{ source: "/harness", destination: "/", permanent: false }];
  },
} satisfies NextConfig;

export default nextConfig;
