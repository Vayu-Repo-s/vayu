import { bindings, defineConfig, defineWorker } from "cf/config";
import { loadEnv } from "vite";
import { workerTarget } from "./tooling/worker-target.ts";

// Ordinary builds stay on dev. Production is a separate, explicit release mode;
// never overwrite the local/preview credentials to deploy it.
export default defineConfig(({ mode }) => {
  const envMode = mode === "release" ? "release" : "production";
  const publicEnv = loadEnv(envMode, process.cwd(), "NEXT_PUBLIC_");
  const target = workerTarget(mode, { ...publicEnv, ...loadEnv(envMode, process.cwd(), "VAYU_WORKER_") });
  return {
  worker: defineWorker({
    name: target.name,
    domains: target.domains,
    workersDev: target.workersDev,
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-11-23",
    compatibilityFlags: ["nodejs_compat"],
    observability: { enabled: true, headSamplingRate: 1, redactQueryString: true,
      logs: { enabled: true, invocationLogs: false }, traces: { enabled: false } },
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    env: {
      ASSETS: bindings.assets(),
      CLERK_SECRET_KEY: bindings.secret(),
      NEXT_PUBLIC_CONVEX_URL: bindings.text(target.convexUrl),
      NEXT_PUBLIC_CONVEX_SITE_URL: bindings.text(publicEnv.NEXT_PUBLIC_CONVEX_SITE_URL ?? ""),
      NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: bindings.text(target.clerkKey),
      // Suppress raw framework logs that could include trader messages.
      VINEXT_QUIET: bindings.text("1"),
    },
  }),
  };
});
