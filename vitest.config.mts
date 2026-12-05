import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "edge-runtime",
    include: ["convex/**/*.test.ts", "test/**/*.test.ts"],
    server: { deps: { inline: ["convex-test", "@convex-dev/agent"] } },
  },
});
