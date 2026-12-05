// Configuration from the environment. Secrets (MCP_SERVICE_SECRET, CLERK_SECRET_KEY, VAYU_MCP_DEV_TOKEN) are read
// here and only passed to the Convex client and the token verifiers: never logged, never put in tool results.

export type Config = {
  port: number;
  host: string;
  /** Public origin clients use to reach this server (no path). Local only for now: http://127.0.0.1:<port>. */
  baseUrl: string;
  /** MCP endpoint path. The OAuth resource is baseUrl + mcpPath. */
  mcpPath: string;
  /** Convex HTTP actions origin, e.g. https://<deployment>.convex.site */
  convexSiteUrl: string;
  serviceSecret: string;
  /** Clerk issuer (the Vayu app's Frontend API), the OAuth authorization server. */
  clerkIssuer: string;
  clerkSecretKey: string | null;
  /** Expected `aud` of Clerk OAuth access tokens; unset = not checked (see backend.md §MCP). */
  audience: string | null;
  /** Local testing without Clerk OAuth: a static bearer token that acts as a dev-smoke owner. */
  devToken: { token: string; owner: string } | null;
  /** The Vayu web app, for the "open in Vayu" link. */
  appUrl: string;
  /** Built MCP Apps view (frontend agent), served as ui://vayu/dashboard.html when present. */
  viewFile: string;
  /** Built in-chat import view (frontend agent), served as ui://vayu/import.html when present. */
  importViewFile: string;
  /** Built one-time upload page (frontend agent), served at GET /upload when present. */
  uploadPageFile: string;
};

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required (see mcp/README.md).`);
  return value;
}

const optional = (name: string) => process.env[name]?.trim() || null;
const trimSlash = (s: string) => s.replace(/\/+$/, "");

export function loadConfig(): Config {
  const port = Number(process.env.PORT ?? 3100);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be an integer between 1 and 65535.");
  const host = optional("HOST") ?? "127.0.0.1";
  // Local only (decided with the user 2026-11-28): refuse to listen beyond loopback until hosting is chosen.
  if (!LOCAL_HOSTS.has(host)) throw new Error("HOST must be a loopback address: the Vayu MCP server is local only for now.");

  const serviceSecret = required("MCP_SERVICE_SECRET");
  if (serviceSecret.length < 32) throw new Error("MCP_SERVICE_SECRET must be at least 32 characters.");

  const devTokenValue = optional("VAYU_MCP_DEV_TOKEN");
  const devOwner = optional("VAYU_MCP_DEV_OWNER") ?? "dev-smoke|mcp";
  if (devTokenValue && devTokenValue.length < 24) throw new Error("VAYU_MCP_DEV_TOKEN must be at least 24 characters.");
  if (devTokenValue && !/^dev-smoke\|[A-Za-z0-9_-]{1,40}$/.test(devOwner))
    throw new Error("VAYU_MCP_DEV_OWNER must be a dev-smoke owner (dev-smoke|<name>).");

  const clerkSecretKey = optional("CLERK_SECRET_KEY");
  if (!clerkSecretKey && !devTokenValue) throw new Error("Set CLERK_SECRET_KEY (Clerk OAuth) or VAYU_MCP_DEV_TOKEN (local testing).");

  return {
    port,
    host,
    baseUrl: trimSlash(optional("VAYU_MCP_BASE_URL") ?? `http://127.0.0.1:${port}`),
    mcpPath: "/mcp",
    convexSiteUrl: trimSlash(required("CONVEX_SITE_URL")),
    serviceSecret,
    clerkIssuer: trimSlash(required("CLERK_ISSUER")),
    clerkSecretKey,
    audience: optional("VAYU_MCP_AUDIENCE"),
    devToken: devTokenValue ? { token: devTokenValue, owner: devOwner } : null,
    appUrl: trimSlash(optional("VAYU_APP_URL") ?? "http://localhost:3000"),
    viewFile: optional("VAYU_MCP_VIEW_FILE") ?? new URL("../view/dashboard.html", import.meta.url).pathname,
    importViewFile: optional("VAYU_MCP_IMPORT_VIEW_FILE") ?? new URL("../view/import.html", import.meta.url).pathname,
    uploadPageFile: optional("VAYU_MCP_UPLOAD_PAGE_FILE") ?? new URL("../view/upload.html", import.meta.url).pathname,
  };
}
