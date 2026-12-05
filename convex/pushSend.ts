"use node";
// Sends web push notifications (feature 8, backend.md §7.20). Node runtime for the web-push library.

import { v } from "convex/values";
import { sendNotification } from "web-push";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { reportError, telemetryUserId } from "./lib/telemetry";

/** "403 Forbidden…" → "push_status_403": the status only, never the push service's message. */
const failedCode = (error: string) => (/^\d{3}\b/.test(error) ? `push_status_${error.slice(0, 3)}` : "push_failed");

const vPayload = v.object({
  title: v.string(),
  body: v.string(),
  url: v.string(),
  tag: v.string(),
  journalId: v.union(v.string(), v.null()),
  threadId: v.union(v.string(), v.null()),
  kind: v.union(v.literal("daily_log"), v.literal("week_review"), v.literal("test")),
});

/** Push `payload` to every browser of `ownerId`, then record the outcome (and drop subscriptions that are gone). */
export const send = internalAction({
  args: { ownerId: v.string(), runId: v.optional(v.id("automationRuns")), payload: vPayload },
  handler: async (ctx, { ownerId, runId, payload }) => {
    const subs = await ctx.runQuery(internal.automations.subscriptionsFor, { ownerId });
    const [pub, priv] = [process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY];
    const subject = process.env.VAPID_SUBJECT || "mailto:reminders@vayu.invalid";
    if (subs.length > 0 && (!pub || !priv)) {
      await reportError(new Error("push_not_configured"), { flow: "reminder", fn: "pushSend:send", userId: telemetryUserId(ownerId), code: "push_not_configured" });
      await ctx.runMutation(internal.automations.recordDelivery, {
        runId,
        devices: subs.length,
        delivered: 0,
        error: "push_not_configured",
        sent: [],
        failed: [],
        gone: [],
      });
      return null;
    }
    const sent: string[] = [];
    const gone: string[] = [];
    const failed: { endpoint: string; error: string }[] = [];
    const body = JSON.stringify(payload);
    for (const s of subs) {
      try {
        await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, {
          vapidDetails: { subject, publicKey: pub!, privateKey: priv! },
          // A reminder is stale after a few hours; the session itself stays open in the app.
          TTL: 6 * 3600,
          urgency: "normal",
          topic: payload.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32),
        });
        sent.push(s.endpoint);
      } catch (err) {
        const code = (err as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) gone.push(s.endpoint);
        else failed.push({ endpoint: s.endpoint, error: `${code ?? ""} ${(err as Error).message ?? "push failed"}`.trim() });
      }
    }
    const error = failed.length && !sent.length ? failed[0].error : gone.length && !sent.length ? "subscription_expired" : undefined;
    // Expired subscriptions (404/410) are normal; any other refusal is a delivery fault.
    if (failed.length)
      await reportError(new Error("push_failed"), {
        flow: "reminder",
        fn: "pushSend:send",
        userId: telemetryUserId(ownerId),
        code: failedCode(failed[0].error),
      });
    console.log(JSON.stringify({ event: "push_sent", kind: payload.kind, devices: subs.length, delivered: sent.length, gone: gone.length, failed: failed.length }));
    await ctx.runMutation(internal.automations.recordDelivery, { runId, devices: subs.length, delivered: sent.length, error, sent, failed, gone });
    return null;
  },
});
