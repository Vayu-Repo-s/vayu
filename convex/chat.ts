// Conversational capture. A journal has several sessions (agent threads, lib/sessions.ts); a message goes to
// the session named by threadId, or the journal's general session without one. Sending a message saves it and
// queues a reply in the background, so the mutation returns immediately; replies stream through listMessages.
//
// Reply queue: at most one reply runs per thread. A message sent while a reply
// is running waits, and when the reply finishes, the next reply answers every
// message that arrived meanwhile in one model call (the router "batching" of
// super-agent.md §2.1). Without this, parallel replies read the history before
// the earlier reply was saved.

import { listUIMessages, saveMessage, syncStreams, vStreamArgs } from "@convex-dev/agent";
import { flushAiTelemetry, reportError, telemetryEnabled, telemetryUserId, track } from "./lib/telemetry";
import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, mutation, query, type ActionCtx, type MutationCtx, type QueryCtx } from "./_generated/server";
import { ensureDefaultJournal, scope } from "./lib/journals";
import { noteMemory } from "./lib/memory";
import { requireOwner } from "./lib/auth";
import { requireAi } from "./lib/access";
import { istTimeOf, parseTradingDate } from "./lib/ist";
import { weekOf } from "./lib/review";
import { describeMentions, vMention, type Mention } from "./lib/mentions";
import { ensureGeneral, generalSession, requireSession } from "./lib/sessions";
import { chatProviderOptions, journalAgent, systemForNow } from "./journalAgent";
import {
  attachmentView,
  checkAttachments,
  describeAttachments,
  messageContent,
  saveAttachmentRows,
  vAttachment,
  type AttachmentInput,
  type AttachmentView,
} from "./lib/attachments";
import { runImport, type ImportView } from "./imports";

/** The session a message goes to: the given one (unarchived on send), or the general session. */
async function targetSession(ctx: MutationCtx, journalId: Id<"journals">, threadId: string | undefined): Promise<Doc<"chatThreads">> {
  if (!threadId) return await ensureGeneral(ctx, journalId);
  const row = await requireSession(ctx, journalId, threadId);
  return row.kind ? row : await ensureGeneral(ctx, journalId);
}

/** A reply running longer than this is treated as crashed (e.g. an action timeout) and no longer blocks. */
export const STALE_REPLY_MS = 10 * 60 * 1000;

export type ViewContext = { executionId?: Id<"executions">; date?: string; dashboardId?: string };
const vViewContext = v.object({
  executionId: v.optional(v.id("executions")),
  date: v.optional(v.string()),
  /** The OpenUI dashboard open in the app, so "add weekly P&L to it" edits that one. */
  dashboardId: v.optional(v.string()),
});

/**
 * What the trader has open in the app, as one line for the model. It's saved as a system message just before
 * the trader's message, so it stays in the history (later turns can still resolve "this trade") and the
 * system prompt stays unchanged for prompt caching. UIs should hide messages with role "system".
 */
async function describeContext(ctx: QueryCtx, journalId: Id<"journals">, context: ViewContext | undefined): Promise<string | null> {
  if (!context || (!context.executionId && !context.date && !context.dashboardId)) return null;
  const parts: string[] = [];
  if (context.executionId) {
    const e = await ctx.db.get("executions", context.executionId);
    if (!e || e.journalId !== journalId) throw new ConvexError({ code: "not_found", message: "Execution not found." });
    const time = e.executedAt !== undefined ? ` ${istTimeOf(e.executedAt).slice(0, 5)} IST` : "";
    parts.push(
      `the trade ${e.side === "buy" ? "Buy" : "Sell"} ${e.quantity} ${e.symbol} @ ₹${e.price} on ${e.tradingDate}${time} ` +
        `(execution id ${e._id}${e.status !== "active" ? `, now ${e.status}` : ""})`,
    );
  }
  if (context.date) {
    const d = parseTradingDate(context.date);
    if (!d) throw new ConvexError({ code: "bad_request", message: "context.date must be YYYY-MM-DD." });
    const w = weekOf(d);
    parts.push(`the day ${d} (week ${w.fromDate} to ${w.toDate})`);
  }
  if (context.dashboardId) {
    // Access is enforced by OpenUI Cloud on every dashboard call (as this trader); here we only check the shape.
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(context.dashboardId))
      throw new ConvexError({ code: "bad_request", message: "context.dashboardId is not a dashboard id." });
    parts.push(`the dashboard ${context.dashboardId}`);
  }
  return `[App context] While writing the next message the trader is viewing ${parts.join("; ")}. "This trade", "this day" or "this dashboard" (or "it") refers to it unless they say otherwise.`;
}

/** Save the trader's message and start a reply now, or queue it behind the running one. */
async function postMessage(
  ctx: MutationCtx,
  journalId: Id<"journals">,
  prompt: string,
  context?: ViewContext,
  threadId?: string,
  mentions?: Mention[],
  attachments?: AttachmentInput[],
) {
  // Everything is checked before anything is saved, so a bad context, mention or attachment saves nothing.
  const contextLine = await describeContext(ctx, journalId, context);
  const mentionsLine = await describeMentions(ctx, journalId, mentions);
  const files = await checkAttachments(ctx, attachments ?? []);
  const content = files.length ? await messageContent(ctx, prompt, files) : null;
  const thread = await targetSession(ctx, journalId, threadId);
  // Memory (backend.md §7.17): told once per session and again whenever it changed, before the message.
  const journal = (await ctx.db.get("journals", journalId))!;
  await noteMemory(ctx, journal, thread);
  // Getting-started checklist: "Ask Vayu about a trade" ticks off on the first message.
  if (journal.firstChatAt === undefined) await ctx.db.patch("journals", journalId, { firstChatAt: Date.now() });
  for (const line of [contextLine, mentionsLine, describeAttachments(files)]) {
    if (!line) continue;
    await saveMessage(ctx, components.agent, {
      threadId: thread.threadId,
      userId: journalId,
      message: { role: "system", content: line },
    });
  }
  const { messageId } = content
    ? await saveMessage(ctx, components.agent, { threadId: thread.threadId, userId: journalId, message: { role: "user", content } })
    : await saveMessage(ctx, components.agent, { threadId: thread.threadId, userId: journalId, prompt });
  await saveAttachmentRows(ctx, journalId, thread.threadId, messageId, files);
  const now = Date.now();
  await ctx.db.patch("chatThreads", thread._id, { lastActivityAt: now, lastReadAt: now, archived: false });
  const busy = thread.replyRunning === true && now - (thread.replyStartedAt ?? 0) < STALE_REPLY_MS;
  if (busy) {
    await ctx.db.patch("chatThreads", thread._id, { pendingPromptMessageId: messageId });
    return { threadId: thread.threadId, messageId, queued: true };
  }
  await startReply(ctx, thread, messageId, now);
  return { threadId: thread.threadId, messageId, queued: false };
}

async function startReply(ctx: MutationCtx, thread: Doc<"chatThreads">, promptMessageId: string, now: number) {
  const runId = (thread.replyRunId ?? 0) + 1;
  await ctx.db.patch("chatThreads", thread._id, {
    replyRunning: true,
    replyStartedAt: now,
    replyRunId: runId,
    pendingPromptMessageId: undefined,
  });
  await ctx.scheduler.runAfter(0, internal.chat.generateReply, {
    threadId: thread.threadId,
    journalId: thread.journalId,
    promptMessageId,
    runId,
  });
}

/** Called when a reply ends (success or failure): start the next queued reply, or go idle. */
export const finishReply = internalMutation({
  args: { threadId: v.string(), runId: v.number() },
  handler: async (ctx, args) => {
    const thread = await ctx.db
      .query("chatThreads")
      .withIndex("by_threadId", (q) => q.eq("threadId", args.threadId))
      .unique();
    // A newer run took over (this one was treated as stale): leave its state alone.
    if (!thread || thread.replyRunId !== args.runId) return null;
    const now = Date.now();
    await ctx.db.patch("chatThreads", thread._id, { lastActivityAt: now, lastReplyAt: now });
    if (thread.pendingPromptMessageId) {
      await startReply(ctx, thread, thread.pendingPromptMessageId, now);
    } else {
      await ctx.db.patch("chatThreads", thread._id, { replyRunning: false });
    }
    return null;
  },
});

/** The journal's general session thread id, or null before its first message. Sessions: api.sessions.list. */
export const getThread = query({
  args: { journalId: v.id("journals") },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    return (await generalSession(ctx, journalId))?.threadId ?? null;
  },
});

/**
 * Send a chat message. The agent's reply arrives via listMessages. `queued: true` means a reply was
 * already running; this message is answered by the next reply, together with any others sent meanwhile.
 */
export const sendMessage = mutation({
  args: {
    journalId: v.id("journals"),
    prompt: v.string(),
    /** Optional: the trade and/or day the trader has open, so "add a note to this trade" needs no lookup. */
    context: v.optional(vViewContext),
    /** The session to post in (from api.sessions); omit for the journal's general session. */
    threadId: v.optional(v.string()),
    /** `@` chips in the prompt (from api.harness.searchMentions), at most 10; told to the agent as "[Mentions]". */
    mentions: v.optional(v.array(vMention)),
    /** Files sent with the message (backend.md §7.23), at most 4: images and PDFs go to the agent, a CSV is imported. */
    attachments: v.optional(v.array(vAttachment)),
  },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    const prompt = args.prompt.trim();
    if (!prompt && !args.attachments?.length) throw new ConvexError({ code: "bad_request", message: "Message is empty." });
    if (prompt.length > 8000) throw new ConvexError({ code: "bad_request", message: "Message is too long." });
    await requireAi(ctx, await requireOwner(ctx));
    return await postMessage(ctx, journalId, prompt, args.context, args.threadId, args.mentions, args.attachments);
  },
});

/**
 * Ask the agent for a day or week review (e.g. from a "Review this week" button). Posts the request as a
 * chat message, so the reflection arrives in the thread and is saved for getDayReview / getWeekReview.
 */
export const requestReview = mutation({
  args: {
    journalId: v.id("journals"),
    kind: v.union(v.literal("day"), v.literal("week")),
    date: v.string(),
    /** The session to post in; omit for the general session. */
    threadId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    if (!parseTradingDate(args.date)) throw new ConvexError({ code: "bad_request", message: "date must be YYYY-MM-DD." });
    await requireAi(ctx, await requireOwner(ctx));
    const prompt = args.kind === "day" ? `Review my trading day ${args.date}.` : `Review my trading week containing ${args.date}.`;
    const r = await postMessage(ctx, journalId, prompt, undefined, args.threadId);
    await track(ctx, journalId, "review_requested", { kind: args.kind });
    return r;
  },
});

/**
 * Admin-only smoke test (dashboard or `npx convex run`): send as a fixed owner, without a Clerk session.
 * The owner is prefixed with "dev-smoke|" so this data stays apart from real traders.
 */
export const devSendMessage = internalMutation({
  args: {
    prompt: v.string(),
    owner: v.optional(v.string()),
    /** A journal of that smoke trader; default: their default journal. */
    journalId: v.optional(v.id("journals")),
    context: v.optional(vViewContext),
    threadId: v.optional(v.string()),
    mentions: v.optional(v.array(vMention)),
    /** Storage ids from devUploadAttachment, as for sendMessage. */
    attachments: v.optional(v.array(vAttachment)),
  },
  handler: async (ctx, args) => {
    const ownerId = `dev-smoke|${args.owner ?? "default"}`;
    // A given journalId must belong to that smoke trader; otherwise their default journal.
    const given = args.journalId ? await ctx.db.get("journals", args.journalId) : null;
    if (args.journalId && (!given || given.ownerId !== ownerId || given.status === "deleting"))
      throw new ConvexError({ code: "not_found", message: "Journal not found." });
    const journalId = given?._id ?? (await ensureDefaultJournal(ctx, ownerId)).journalId;
    const r = await postMessage(ctx, journalId, args.prompt.trim(), args.context, args.threadId, args.mentions, args.attachments);
    return { ...r, ownerId, journalId };
  },
});

/**
 * Admin-only smoke helper: store a file as if the app had uploaded it, for devSendMessage's attachments.
 * Give `text` (e.g. a CSV) or `base64` (an image or PDF), and its MIME type.
 */
export const devUploadAttachment = internalAction({
  args: { mimeType: v.string(), text: v.optional(v.string()), base64: v.optional(v.string()) },
  handler: async (ctx, args): Promise<Id<"_storage">> => {
    const bytes = args.base64 !== undefined ? Uint8Array.from(atob(args.base64), (c) => c.charCodeAt(0)) : new TextEncoder().encode(args.text ?? "");
    return await ctx.storage.store(new Blob([bytes], { type: args.mimeType }));
  },
});

/** Step 1 of an attachment: POST the file to this URL (Content-Type = its MIME type); the response is { storageId }. */
export const generateUploadUrl = mutation({
  args: { journalId: v.id("journals") },
  handler: async (ctx, args) => {
    await scope(ctx, args.journalId);
    return await ctx.storage.generateUploadUrl();
  },
});

/**
 * Paginated UI messages plus live stream deltas (for useUIMessages). `attachments` lists the files of the trader's
 * messages on this page (match on messageId = the UI message id), with a URL for thumbnails and downloads.
 */
export const listMessages = query({
  args: { journalId: v.id("journals"), threadId: v.string(), paginationOpts: paginationOptsValidator, streamArgs: vStreamArgs },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    await requireSession(ctx, journalId, args.threadId);
    const paginated = await listUIMessages(ctx, components.agent, { threadId: args.threadId, paginationOpts: args.paginationOpts });
    const streams = await syncStreams(ctx, components.agent, { threadId: args.threadId, streamArgs: args.streamArgs });
    const attachments: AttachmentView[] = [];
    for (const m of paginated.page) {
      if (m.role !== "user") continue;
      for (const d of await ctx.db.query("chatAttachments").withIndex("by_messageId", (q) => q.eq("messageId", m.id)).take(10))
        if (d.journalId === journalId) attachments.push(await attachmentView(ctx, d));
    }
    return { ...paginated, streams, attachments };
  },
});

/** Claim a thread's CSV attachments that still need importing (marks them "importing"). */
export const claimCsvImports = internalMutation({
  args: { threadId: v.string() },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("chatAttachments")
      .withIndex("by_threadId_and_importStatus", (q) => q.eq("threadId", args.threadId).eq("importStatus", "pending"))
      .take(20);
    for (const r of rows) await ctx.db.patch("chatAttachments", r._id, { importStatus: "importing" });
    return rows.map((r) => ({ id: r._id, storageId: r.storageId, name: r.name }));
  },
});

export const finishCsvImport = internalMutation({
  args: { attachmentId: v.id("chatAttachments"), importId: v.id("imports") },
  handler: async (ctx, args) => {
    await ctx.db.patch("chatAttachments", args.attachmentId, { importStatus: "done", importId: args.importId });
    return null;
  },
});

/**
 * Import the CSVs attached since the last reply, each with an "[Import]" note in the session. Returns the last
 * note's message id (the reply's prompt, so the agent sees the results), or null when there was nothing to import.
 */
async function importCsvAttachments(ctx: ActionCtx, journalId: Id<"journals">, threadId: string): Promise<string | null> {
  const pending = await ctx.runMutation(internal.chat.claimCsvImports, { threadId });
  let lastNote: string | null = null;
  for (const a of pending) {
    let result: ImportView;
    const blob = await ctx.storage.get(a.storageId);
    try {
      if (!blob) throw new Error("The file is missing.");
      result = await runImport(ctx, journalId, await blob.text(), a.name, a.storageId);
    } catch (e) {
      // runImport already marked its own import failed and reported unexpected errors; record what the trader sees.
      result = await ctx.runMutation(internal.imports.recordFailedImport, {
        journalId,
        fileName: a.name,
        storageId: blob ? a.storageId : undefined,
        error: e instanceof Error ? e.message : String(e),
      });
    }
    await ctx.runMutation(internal.chat.finishCsvImport, { attachmentId: a.id, importId: result.id as Id<"imports"> });
    lastNote = (await ctx.runMutation(internal.imports.noteInSession, { journalId, threadId, importId: result.id as Id<"imports"> })) ?? lastNote;
  }
  return lastNote;
}

export const generateReply = internalAction({
  args: { threadId: v.string(), journalId: v.id("journals"), promptMessageId: v.string(), runId: v.number() },
  handler: async (ctx, args) => {
    try {
      await reply(ctx, args);
    } finally {
      await ctx.runMutation(internal.chat.finishReply, { threadId: args.threadId, runId: args.runId });
    }
    return null;
  },
});

async function reply(
  ctx: ActionCtx,
  args: { threadId: string; journalId: Id<"journals">; promptMessageId: string },
) {
  // CSV attachments are imported first, so the reply sees the "[Import]" notes (backend.md §7.23).
  const importNote = await importCsvAttachments(ctx, args.journalId, args.threadId);
  if (importNote) args = { ...args, promptMessageId: importNote };
  let agent;
  try {
    agent = journalAgent();
  } catch (e) {
    // Not configured (e.g. no OPENAI_API_KEY): tell the trader in-thread.
    await reportError(e, { flow: "chat", fn: "chat:generateReply", code: "not_configured" });
    const message = e instanceof ConvexError ? (e.data as { message: string }).message : String(e);
    await saveMessage(ctx, components.agent, {
      threadId: args.threadId,
      userId: args.journalId,
      promptMessageId: args.promptMessageId,
      message: { role: "assistant", content: `I can't reply right now: ${message}` },
      agentName: "vayu-journal",
    });
    return;
  }
  const userId = telemetryUserId(await ctx.runQuery(internal.journals.ownerOf, { journalId: args.journalId }));
  try {
    const result = await agent.streamText(
      ctx,
      { threadId: args.threadId, userId: args.journalId },
      {
        promptMessageId: args.promptMessageId,
        system: systemForNow(),
        providerOptions: chatProviderOptions(args.threadId),
        runtimeContext: { userId, sessionId: args.threadId },
        telemetry: {
          isEnabled: telemetryEnabled(),
          functionId: "vayu-journal",
          // Privacy (lib/telemetry.ts contract): no prompts or completions in AI traces.
          recordInputs: false,
          recordOutputs: false,
          includeRuntimeContext: { userId: true, sessionId: true },
        },
      },
      { saveStreamDeltas: true },
    );
    await result.consumeStream();
  } catch (e) {
    await reportError(e, { flow: "chat", fn: "chat:generateReply", userId, code: "reply_failed" });
    throw e;
  } finally {
    await flushAiTelemetry();
  }
}
