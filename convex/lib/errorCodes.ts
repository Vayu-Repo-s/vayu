// Error codes for telemetry (lib/telemetry.ts): never the message. Kept apart so a sink can use them without
// importing the seam it plugs into.
import { ConvexError } from "convex/values";

/** The error's code: a ConvexError's `data.code`, else a status-like code, else the fallback. Never the message. */
export function errorCode(err: unknown, fallback?: string): string | null {
  if (err instanceof ConvexError) {
    const code = (err.data as { code?: unknown } | null)?.code;
    if (typeof code === "string") return code;
  }
  const status = (err as { statusCode?: unknown; status?: unknown } | null)?.statusCode ?? (err as { status?: unknown } | null)?.status;
  if (typeof status === "number") return `status_${status}`;
  return fallback ?? null;
}

/** Codes that are the trader's own input or plan, not a fault: never reported. */
const EXPECTED = new Set(["bad_request", "not_found", "payment_required", "unauthenticated", "conflict", "too_large", "busy", "limit_reached"]);
export function isExpected(err: unknown): boolean {
  const code = errorCode(err);
  return code !== null && EXPECTED.has(code);
}
