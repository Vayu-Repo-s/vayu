// Client for the Convex MCP bridge (POST <CONVEX_SITE_URL>/mcp/v1, convex/http.ts). Sends the service secret and
// the owner this server verified from the trader's OAuth token. The trader's token itself never leaves this server.
// The upload-link ops (uploadLinkInfo, uploadLinkImport) send no owner: Convex acts for the link's own trader.

import type { Config } from "./config.js";

export type BridgeOp =
  | "listJournals"
  | "dashboardView"
  | "dashboardQuery"
  | "dashboardSession"
  | "importFile"
  | "importStatus"
  | "uploadLinkCreate"
  | "uploadLinkInfo"
  | "uploadLinkImport"
  | "noteSave"
  | "noteCorrect"
  | "notesGet";

/** A refusal or failure from Convex, with its error code (not_found, unauthenticated, bad_request, ...). */
export class BridgeError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function bridge(config: Config) {
  const url = `${config.convexSiteUrl}/mcp/v1`;
  return async function call<T>(op: BridgeOp, owner: string, args: Record<string, unknown> = {}): Promise<T> {
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${config.serviceSecret}` },
        body: JSON.stringify({ op, owner, args }),
        signal: AbortSignal.timeout(op === "importFile" || op === "uploadLinkImport" ? 120_000 : 45_000),
      });
    } catch {
      throw new BridgeError("unavailable", "Vayu is unreachable right now. Try again in a moment.");
    }
    if (res.status === 401 || res.status === 503) {
      console.error(JSON.stringify({ event: "mcp_bridge_refused", status: res.status }));
      throw new BridgeError("unavailable", "Vayu's connection to the journal isn't configured.");
    }
    if (!res.ok) throw new BridgeError("unavailable", "Vayu couldn't complete that request.");
    const body = (await res.json()) as { ok: true; value: T } | { ok: false; error: { code: string; message: string } };
    if (!body.ok) throw new BridgeError(body.error.code, body.error.message);
    return body.value;
  };
}

export type Bridge = ReturnType<typeof bridge>;
