import { ConvexError } from "convex/values";
import type { ActionCtx, MutationCtx, QueryCtx } from "../_generated/server";

/**
 * The journal owner for this request: the Clerk identity's tokenIdentifier
 * (issuer + subject), which is stable and unique across issuers. Never accept
 * an owner from function arguments.
 */
export async function requireOwner(ctx: QueryCtx | MutationCtx | ActionCtx): Promise<string> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new ConvexError({ code: "unauthenticated", message: "Sign in to use your journal." });
  return identity.tokenIdentifier;
}

export function notFound(what: string): never {
  throw new ConvexError({ code: "not_found", message: `${what} not found.` });
}

export function badRequest(message: string): never {
  throw new ConvexError({ code: "bad_request", message });
}
