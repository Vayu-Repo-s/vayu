// Web push subscriptions (feature 8, backend.md §7.20). User-wide: a trader's reminders reach every browser they
// turned notifications on in. Never takes an owner id: the caller's Clerk identity owns the subscription.

import { v } from "convex/values";
import { internal } from "./_generated/api";
import { mutation, query } from "./_generated/server";
import { badRequest, requireOwner } from "./lib/auth";
import { checkSubscription, pushPublicKey } from "./lib/push";

const MAX_DEVICES = 10;

/** Push readiness for the signed-in trader. With `endpoint`: whether this browser is subscribed. */
export const status = query({
  args: { endpoint: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const ownerId = await requireOwner(ctx);
    const subs = await ctx.db.query("pushSubscriptions").withIndex("by_ownerId", (q) => q.eq("ownerId", ownerId)).take(50);
    return {
      publicKey: pushPublicKey(),
      devices: subs.length,
      thisDevice: args.endpoint ? subs.some((s) => s.endpoint === args.endpoint) : false,
    };
  },
});

/** Save this browser's PushSubscription (toJSON(): endpoint, keys.p256dh, keys.auth). Idempotent per endpoint. */
export const subscribe = mutation({
  args: { endpoint: v.string(), p256dh: v.string(), auth: v.string(), userAgent: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const ownerId = await requireOwner(ctx);
    const s = checkSubscription(args);
    if (!s) badRequest("That isn't a valid push subscription.");
    const existing = await ctx.db.query("pushSubscriptions").withIndex("by_endpoint", (q) => q.eq("endpoint", s.endpoint)).unique();
    if (existing) {
      // Same browser, maybe another trader signed in now: it belongs to whoever subscribed last.
      await ctx.db.patch("pushSubscriptions", existing._id, { ...s, ownerId, lastError: undefined });
    } else {
      const mine = await ctx.db.query("pushSubscriptions").withIndex("by_ownerId", (q) => q.eq("ownerId", ownerId)).take(MAX_DEVICES + 1);
      if (mine.length >= MAX_DEVICES) {
        // Drop the oldest so a trader who re-installs often never gets stuck.
        await ctx.db.delete("pushSubscriptions", mine[0]._id);
      }
      await ctx.db.insert("pushSubscriptions", { ...s, ownerId, createdAt: Date.now() });
    }
    const devices = await ctx.db.query("pushSubscriptions").withIndex("by_ownerId", (q) => q.eq("ownerId", ownerId)).take(50);
    return { devices: devices.length };
  },
});

/** Forget this browser (notifications turned off or signing out). Only the caller's own subscription. */
export const unsubscribe = mutation({
  args: { endpoint: v.string() },
  handler: async (ctx, args) => {
    const ownerId = await requireOwner(ctx);
    const existing = await ctx.db.query("pushSubscriptions").withIndex("by_endpoint", (q) => q.eq("endpoint", args.endpoint)).unique();
    if (existing && existing.ownerId === ownerId) await ctx.db.delete("pushSubscriptions", existing._id);
    return null;
  },
});

/** Send a test notification to all the caller's browsers now. Returns how many it will try. */
export const sendTest = mutation({
  args: {},
  handler: async (ctx) => {
    const ownerId = await requireOwner(ctx);
    const subs = await ctx.db.query("pushSubscriptions").withIndex("by_ownerId", (q) => q.eq("ownerId", ownerId)).take(50);
    if (subs.length === 0) return { devices: 0 };
    await ctx.scheduler.runAfter(0, internal.pushSend.send, {
      ownerId,
      payload: {
        title: "Vayu reminders are on",
        body: "This is how your log and weekly review reminders will arrive.",
        url: "/harness",
        tag: "vayu-test",
        journalId: null,
        threadId: null,
        kind: "test",
      },
    });
    return { devices: subs.length };
  },
});
