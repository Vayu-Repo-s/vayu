import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { env } from "./_generated/server";
import { ConvexError } from "convex/values";
import { runOp } from "./mcp";

const http = httpRouter();


/** Constant-time string comparison (both sides hashed, so length doesn't leak either). */
async function sameSecret(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(a)), crypto.subtle.digest("SHA-256", enc.encode(b))]);
  const ax = new Uint8Array(x);
  const by = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < ax.length; i++) diff |= ax[i] ^ by[i];
  return diff === 0 && a.length > 0;
}

/**
 * The Vayu MCP server's bridge (convex/mcp.ts). Server-to-server only: `Authorization: Bearer <MCP_SERVICE_SECRET>`
 * and a JSON body `{ op, owner, args }`, where `owner` is the trader the MCP server verified from their Clerk OAuth
 * token. Replies `{ ok: true, value }` or `{ ok: false, error: { code, message } }` (200), 401 for a bad secret,
 * 503 when MCP_SERVICE_SECRET isn't set.
 */
http.route({
  path: "/mcp/v1",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const secret = env.MCP_SERVICE_SECRET;
    if (!secret || secret.length < 32) return new Response("MCP bridge not configured", { status: 503 });
    const auth = req.headers.get("authorization") ?? "";
    const given = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (!(await sameSecret(given, secret))) return new Response("Unauthorized", { status: 401 });
    let body: { op?: unknown; owner?: unknown; args?: unknown };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return Response.json({ ok: false, error: { code: "bad_request", message: "Body must be JSON." } });
    }
    const args = body.args && typeof body.args === "object" ? (body.args as Record<string, unknown>) : {};
    try {
      const value = await runOp(ctx, body.op, body.owner, args);
      return Response.json({ ok: true, value: value ?? null });
    } catch (e) {
      if (e instanceof ConvexError) {
        const data = e.data as { code?: string; message?: string };
        return Response.json({ ok: false, error: { code: data?.code ?? "error", message: data?.message ?? "Request failed." } });
      }
      console.error(JSON.stringify({ event: "mcp_bridge_failed", op: String(body.op), message: e instanceof Error ? e.message : String(e) }));
      return Response.json({ ok: false, error: { code: "internal", message: "Vayu couldn't complete that request." } });
    }
  }),
});

export default http;
