// Delivers one product event that lib/telemetry.ts `track` scheduled after its write committed. Delivery failures
// are the sink's to log and drop: telemetry never affects the trader's request.
import { v } from "convex/values";
import { internalAction } from "../_generated/server";
import { sendEvent } from "../lib/telemetry";

export const capture = internalAction({
  args: {
    event: v.string(),
    userId: v.string(),
    properties: v.record(v.string(), v.union(v.string(), v.number(), v.boolean(), v.null())),
    timestamp: v.number(),
  },
  returns: v.null(),
  handler: async (_ctx, args) => {
    await sendEvent(args.event, args.userId, args.properties, args.timestamp);
    return null;
  },
});
