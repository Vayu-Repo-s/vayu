// Which Cloudflare Worker a build deploys to. Ordinary builds are a preview (Clerk test keys); `--mode release` is
// production (Clerk live keys).
// Open-source build: Convex comes from NEXT_PUBLIC_CONVEX_URL; set VAYU_WORKER_NAME (default "vayu", "vayu-preview" for
// previews) and, for a release on your own domain, VAYU_WORKER_DOMAINS (comma-separated).
type PublicEnvironment = Record<string, string | undefined>;

export function workerTarget(
  mode: string | undefined,
  env: PublicEnvironment,
) {
  const release = mode === "release";
  const key = env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ?? "";
  const keyPrefix = release ? "pk_live_" : "pk_test_";
  const convexUrl = env.NEXT_PUBLIC_CONVEX_URL ?? "";
  if (!convexUrl || !key.startsWith(keyPrefix)) {
    throw new Error(`Worker ${release ? "release" : "preview"} needs NEXT_PUBLIC_CONVEX_URL and a Clerk ${release ? "live" : "test"} publishable key.`);
  }
  const name = env.VAYU_WORKER_NAME || (release ? "vayu" : "vayu-preview");
  const domains = release ? (env.VAYU_WORKER_DOMAINS ?? "").split(",").map((d) => d.trim()).filter(Boolean) : [];
  return {
    name,
    domains,
    workersDev: !release || domains.length === 0,
    convexUrl,
    clerkKey: key,
  };
}
