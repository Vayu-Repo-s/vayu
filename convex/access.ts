// For actions (dashboard builds and edits): whether the owner may use Vayu AI (lib/access.ts).
import { v } from "convex/values";
import { internalQuery } from "./_generated/server";
import { hasAiAccess } from "./lib/access";

export const hasAi = internalQuery({
  args: { ownerId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { ownerId }) => await hasAiAccess(ctx, ownerId),
});
