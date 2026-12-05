// One-time upload link routes (feature 2 fallback when the host has no in-chat file picker). Served on this local
// server, outside MCP auth: the link's token is the credential. It is single use, expires after 15 minutes and is
// bound in Convex to the trader and journal that asked for it; only its SHA-256 is stored there.
//
//   GET  /upload?t=TOKEN       the upload page (mcp/view/upload.html, built by the frontend agent)
//   GET  /upload/info?t=TOKEN  { ok, value: { status: ready|used|expired, journalName, expiresAt } }
//   POST /upload?t=TOKEN       raw CSV body (≤ 4 MB; FastMCP's transport caps bodies at 4 MiB), optional x-file-name header (URL-encoded)
//
// Every route checks the Host header (DNS rebinding) and the POST checks Origin, since FastMCP's guards don't cover
// custom routes. The token never appears in logs.

import { existsSync, readFileSync } from "node:fs";
import type { CustomRouteConfig, CustomRouteHandler } from "@prefecthq/fastmcp-ts/server";
import type { Config } from "./config.js";
import { BridgeError, type Bridge } from "./convex.js";
import type { ImportView } from "./format.js";

const MAX_BYTES = 4_000_000;
const MAX_ROW_ERRORS = 50;
const TOKEN = /^[A-Za-z0-9_-]{20,100}$/;

const BASE_HEADERS = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};
const PAGE_CSP =
  "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; " +
  "frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...BASE_HEADERS, "content-type": "application/json; charset=utf-8" } });
const fail = (status: number, code: string, message: string) => json(status, { ok: false, error: { code, message } });

const STATUS: Record<string, number> = {
  bad_request: 400,
  not_found: 404,
  link_used: 410,
  link_expired: 410,
  conflict: 409,
  too_large: 413,
  unauthenticated: 404,
  unavailable: 503,
};

export function uploadRoutes(config: Config, call: Bridge): { config: CustomRouteConfig; handler: CustomRouteHandler }[] {
  const port = new URL(config.baseUrl).port || String(config.port);
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
  const origins = new Set([...hosts].map((h) => `http://${h}`));

  const hostOk = (req: Request) => hosts.has(req.headers.get("host") ?? "");
  const tokenOf = (req: Request) => {
    const t = new URL(req.url).searchParams.get("t") ?? "";
    return TOKEN.test(t) ? t : null;
  };
  const bridgeFail = (e: unknown) => {
    if (e instanceof BridgeError) return fail(STATUS[e.code] ?? 400, e.code, e.message);
    console.error(JSON.stringify({ event: "mcp_upload_failed", message: e instanceof Error ? e.message : String(e) }));
    return fail(500, "internal", "Vayu couldn't complete that upload. Try again in a moment.");
  };
  const invalidLink = () => fail(404, "not_found", "This upload link isn't valid. Ask Vayu in your chat for a new one.");

  const page: CustomRouteHandler = (req) => {
    if (!hostOk(req)) return fail(421, "bad_host", "Open the upload link exactly as Vayu gave it.");
    if (!existsSync(config.uploadPageFile))
      return new Response("The upload page isn't built yet.", { status: 503, headers: { ...BASE_HEADERS, "content-type": "text/plain; charset=utf-8" } });
    return new Response(readFileSync(config.uploadPageFile, "utf8"), {
      status: 200,
      headers: { ...BASE_HEADERS, "content-type": "text/html; charset=utf-8", "content-security-policy": PAGE_CSP, "x-frame-options": "DENY" },
    });
  };

  const upload: CustomRouteHandler = async (req) => {
    if (!hostOk(req)) return fail(421, "bad_host", "Open the upload link exactly as Vayu gave it.");
    const origin = req.headers.get("origin");
    if (origin && !origins.has(origin)) return fail(403, "forbidden", "Upload from the Vayu upload page.");
    const token = tokenOf(req);
    if (!token) return invalidLink();
    const declared = Number(req.headers.get("content-length") ?? "0");
    if (declared > MAX_BYTES) return tooLarge();

    let body: Uint8Array | null;
    try {
      body = await readCapped(req);
    } catch (e) {
      // The transport's own 4 MiB cap (RequestBodyTooLargeError) surfaces here when the body is read.
      if (e instanceof Error && e.name === "RequestBodyTooLargeError") return tooLarge();
      throw e;
    }
    if (body === null) return tooLarge();
    let csv: string;
    try {
      csv = new TextDecoder("utf-8", { fatal: true }).decode(body);
    } catch {
      return fail(400, "bad_request", "This file isn't a text CSV. Download the tradebook from Zerodha Console → Reports → Tradebook as CSV.");
    }
    if (!csv.trim()) return fail(400, "bad_request", "The file is empty.");
    let fileName: string | undefined;
    try {
      fileName = decodeURIComponent(req.headers.get("x-file-name") ?? "").trim().slice(0, 200) || undefined;
    } catch {
      fileName = undefined;
    }

    try {
      const r = await call<{ import: ImportView; journal: { name: string } }>("uploadLinkImport", "", { token, csv, fileName });
      const imp = { ...r.import, rowErrors: r.import.rowErrors.slice(0, MAX_ROW_ERRORS) };
      return json(200, { ok: true, journalName: r.journal.name, import: imp });
    } catch (e) {
      return bridgeFail(e);
    }
  };

  const info: CustomRouteHandler = async (req) => {
    if (!hostOk(req)) return fail(421, "bad_host", "Open the upload link exactly as Vayu gave it.");
    const token = tokenOf(req);
    if (!token) return invalidLink();
    try {
      return json(200, { ok: true, value: await call("uploadLinkInfo", "", { token }) });
    } catch (e) {
      return bridgeFail(e);
    }
  };

  return [
    { config: { path: "/upload", methods: ["GET", "POST"] }, handler: (req) => (req.method.toUpperCase() === "POST" ? upload(req) : page(req)) },
    { config: { path: "/upload/info", methods: ["GET"] }, handler: info },
  ];
}

const tooLarge = () =>
  fail(413, "too_large", "This file is over 4 MB. Export a shorter date range from Zerodha Console and import it in parts.");

/** The request body, or null once it passes MAX_BYTES (stops reading there). */
async function readCapped(req: Request): Promise<Uint8Array | null> {
  if (!req.body) return new Uint8Array();
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}
