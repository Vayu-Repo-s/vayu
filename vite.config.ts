import { defineConfig } from "vite";
import vinext from "vinext";
import { cloudflare } from "@cloudflare/vite-plugin";
import nextConfig from "./next.config";

// Comparison builds only; the Next.js baseline and default preview keep both on.
const comparison = process.env.VAYU_PREVIEW_CACHE_COMPARISON;

export default defineConfig({
  plugins: [
    vinext({ nextConfig: {
      ...nextConfig,
      ...(comparison === "no-cache" || comparison === "neither" ? { cacheComponents: false } : {}),
      ...(comparison === "no-prefetch" || comparison === "neither" ? { partialPrefetching: false } : {}),
    } }),
    cloudflare({
      viteEnvironment: {
        name: "rsc",
        childEnvironments: ["ssr"],
      },
    }),
  ],
});
