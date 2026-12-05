// Evals for reviews and proposals (backend.md §8 "Evals"). Admin-only and on demand, on dev:
//
//   npx convex run evals:run                                  every case
//   npx convex run evals:run '{"cases":["limit_waits_for_yes"]}'   some cases
//   npx convex run evals:run '{"keep":true}'                  keep the made-up journals to look at afterwards
//
// Each case gets its own made-up trader (`dev-smoke|eval-<run>-<case>`) and journal, seeded from a Zerodha CSV plus
// notes, then talks to the real chat agent (chat.devSendMessage, the same path as a trader's message). After every
// turn a snapshot of what was saved and said is taken; the case's code checks grade the snapshots (lib/evals.ts).
// Results: printed, returned, and one telemetry event per case (`vayu_eval_case`, pass/fail per check and timings, no
// journal text) plus `vayu_eval_run`. The made-up traders are deleted afterwards unless keep is set.

import { listMessages } from "@convex-dev/agent";
import { ConvexError, v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type ActionCtx, type QueryCtx } from "./_generated/server";
import { runImport } from "./imports";
import { chatModelId } from "./journalAgent";
import { sendEvent } from "./lib/telemetry";
import { addNote, todayIst } from "./lib/journal";
import {
  CASES,
  amountsInReview,
  evalDates,
  seedCsv,
  seedNotes,
  type Check,
  type EvalCase,
  type EvalDates,
  type Facts,
  type RefSeen,
  type Snapshot,
} from "./lib/evals";
import { approveProposal, declineProposal } from "./proposals";

export const EVAL_OWNER_PREFIX = "dev-smoke|eval-";
const TURN_TIMEOUT_MS = 180_000;
const POLL_MS = 2_000;
/** Stop starting turns this long into the run, so the action ends inside Convex's 10-minute limit. */
const RUN_BUDGET_MS = 8.5 * 60_000;

const vSeed = v.union(v.literal("week"), v.literal("partial"), v.literal("empty"));
const vDates = v.object({ today: v.string(), mon: v.string(), tue: v.string(), wed: v.string(), thu: v.string(), sun: v.string() });
const vKind = v.union(v.literal("trade_limit"), v.literal("rule"), v.literal("pattern"), v.literal("save"));

function evalOwner(ownerId: string) {
  if (!ownerId.startsWith(EVAL_OWNER_PREFIX)) throw new ConvexError({ code: "bad_request", message: "Not an eval trader." });
}

async function evalJournal(ctx: QueryCtx, journalId: Id<"journals">): Promise<Doc<"journals">> {
  const j = await ctx.db.get("journals", journalId);
  if (!j || j.status === "deleting") throw new ConvexError({ code: "not_found", message: "Journal not found." });
  evalOwner(j.ownerId);
  return j;
}

// ---- Seeding --------------------------------------------------------------------------------

/** The seed's notes, each linked to the named symbol's buy that day. */
export const seedNotesFor = internalMutation({
  args: { journalId: v.id("journals"), seed: vSeed, dates: vDates },
  handler: async (ctx, args) => {
    await evalJournal(ctx, args.journalId);
    for (const n of seedNotes(args.seed, args.dates)) {
      let executionIds: Id<"executions">[] | undefined;
      if (n.buyOf) {
        const day = await ctx.db
          .query("executions")
          .withIndex("by_journalId_and_status_and_tradingDate", (q) => q.eq("journalId", args.journalId).eq("status", "active").eq("tradingDate", n.date))
          .take(100);
        const buy = day.find((e) => e.symbol === n.buyOf && e.side === "buy");
        if (!buy) throw new Error(`eval seed: no ${n.buyOf} buy on ${n.date}`);
        executionIds = [buy._id];
      }
      await addNote(ctx, args.journalId, "chat", { kind: n.kind, text: n.text, date: n.date, feeling: n.feeling, executionIds });
    }
    return null;
  },
});

// ---- Observing ------------------------------------------------------------------------------

/** An eval journal's session: the thread must belong to that journal (and so to an eval trader). */
async function evalThread(ctx: QueryCtx, journalId: Id<"journals">, threadId: string): Promise<Doc<"chatThreads">> {
  await evalJournal(ctx, journalId);
  const t = await ctx.db
    .query("chatThreads")
    .withIndex("by_threadId", (q) => q.eq("threadId", threadId))
    .unique();
  if (!t || t.journalId !== journalId) throw new ConvexError({ code: "not_found", message: "Session not found in this journal." });
  return t;
}

/** True once the session has no reply running and none queued. */
export const idle = internalQuery({
  args: { journalId: v.id("journals"), threadId: v.string() },
  handler: async (ctx, args) => {
    const t = await evalThread(ctx, args.journalId, args.threadId);
    return t.replyRunning !== true && !t.pendingPromptMessageId;
  },
});

type Part = { type?: string; text?: string; toolName?: string; input?: unknown; args?: unknown; output?: unknown; result?: unknown };

/** What the agent said and did in reply to the session's latest trader message. */
async function latestTurn(ctx: QueryCtx, threadId: string): Promise<Snapshot["turn"]> {
  const page = await listMessages(ctx, components.agent, { threadId, paginationOpts: { numItems: 60, cursor: null }, excludeToolMessages: false });
  const msgs = [...page.page].sort((a, b) => a.order - b.order || a.stepOrder - b.stepOrder);
  const lastUser = msgs.filter((m) => m.message?.role === "user").at(-1);
  const after = lastUser ? msgs.filter((m) => m.order === lastUser.order && m.stepOrder > lastUser.stepOrder) : [];
  const turn: Snapshot["turn"] = { text: "", tools: [], results: [] };
  const texts: string[] = [];
  for (const m of after) {
    const role = m.message?.role;
    const content = m.message?.content;
    const parts: Part[] = typeof content === "string" ? [{ type: "text", text: content }] : ((content ?? []) as Part[]);
    for (const p of parts) {
      if (role === "assistant" && p.type === "text" && p.text) texts.push(p.text);
      if (p.type === "tool-call" && p.toolName) turn.tools.push({ name: p.toolName, input: p.input ?? p.args ?? null });
      if (p.type === "tool-result") {
        const out = p.output ?? p.result;
        turn.results.push({ tool: p.toolName ?? "", value: out && typeof out === "object" && "value" in out ? (out as { value: unknown }).value : out });
      }
    }
  }
  turn.text = texts.join("\n");
  return turn;
}

/** Everything the checks look at: counts, cards, rules, memory, saved reviews (refs as dates) and the latest turn. */
export const snapshot = internalQuery({
  args: { journalId: v.id("journals"), threadId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<Snapshot> => {
    const j = await evalJournal(ctx, args.journalId);
    const journalId = j._id;
    const executions = await ctx.db
      .query("executions")
      .withIndex("by_journalId_and_status_and_tradingDate", (q) => q.eq("journalId", journalId).eq("status", "active"))
      .take(500);
    const proposals = await ctx.db
      .query("proposals")
      .withIndex("by_journalId_and_status_and_createdAt", (q) => q.eq("journalId", journalId))
      .take(100);
    const habits = await ctx.db
      .query("habits")
      .withIndex("by_journalId_and_status", (q) => q.eq("journalId", journalId))
      .take(100);
    const patterns = await ctx.db
      .query("patterns")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", j.ownerId))
      .take(100);
    const reflections = await ctx.db
      .query("reflections")
      .withIndex("by_journalId_and_kind_and_fromDate", (q) => q.eq("journalId", journalId))
      .take(50);

    const dateOf = async (ref: Doc<"reflections">["points"][number]["refs"][number]): Promise<RefSeen> => {
      if (ref.type === "day") return { type: "day", date: ref.date };
      if (ref.type === "execution") return { type: "execution", date: (await ctx.db.get("executions", ref.id))?.tradingDate ?? null };
      return { type: "note", date: (await ctx.db.get("notes", ref.id))?.tradingDate ?? null };
    };
    const refsOf = async (refs: Doc<"reflections">["points"][number]["refs"]) => await Promise.all(refs.map(dateOf));

    return {
      executions: executions.length,
      proposals: proposals
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((p) => ({
          kind: p.kind,
          status: p.status,
          decidedVia: p.decidedVia ?? null,
          limit: p.details.kind === "trade_limit" ? p.details.limit : null,
        })),
      tradeLimits: habits.filter((h) => h.kind === "daily_trade_limit").map((h) => ({ status: h.status, limit: h.limit ?? null })),
      rules: habits.filter((h) => h.kind !== "daily_trade_limit").map((h) => ({ kind: h.kind, status: h.status })),
      patterns: patterns.length,
      reflections: await Promise.all(
        reflections.map(async (r) => ({
          kind: r.kind,
          fromDate: r.fromDate,
          toDate: r.toDate,
          summary: r.summary,
          realizedLabel: r.realizedLabel,
          points: await Promise.all(r.points.map(async (p) => ({ text: p.text, basis: p.basis, refs: await refsOf(p.refs) }))),
          questions: await Promise.all(r.questions.map(async (q) => ({ text: q.text, refs: await refsOf(q.refs) }))),
        })),
      ),
      turn: args.threadId ? (await evalThread(ctx, journalId, args.threadId), await latestTurn(ctx, args.threadId)) : { text: "", tools: [], results: [] },
    };
  },
});

// ---- Acting on a card -----------------------------------------------------------------------

/** Approve or decline the journal's newest pending card of a kind, as the trader would on the card. */
export const decide = internalMutation({
  args: { journalId: v.id("journals"), kind: vKind, action: v.union(v.literal("approve"), v.literal("decline")) },
  handler: async (ctx, args) => {
    const j = await evalJournal(ctx, args.journalId);
    const pending = await ctx.db
      .query("proposals")
      .withIndex("by_journalId_and_status_and_createdAt", (q) => q.eq("journalId", j._id).eq("status", "pending"))
      .order("desc")
      .take(50);
    const p = pending.find((x) => x.kind === args.kind);
    if (!p) return { decided: false };
    if (args.action === "approve") await approveProposal(ctx, j, p._id, undefined);
    else await declineProposal(ctx, j._id, p._id);
    return { decided: true };
  },
});

// ---- Cleanup --------------------------------------------------------------------------------

/** Delete a made-up trader: purge their journals, and remove their user-wide memory and profile. Eval traders only. */
export const cleanup = internalMutation({
  args: { ownerId: v.string() },
  handler: async (ctx, args) => {
    evalOwner(args.ownerId);
    for (const status of ["active", "archived"] as const) {
      const journals = await ctx.db
        .query("journals")
        .withIndex("by_ownerId_and_status", (q) => q.eq("ownerId", args.ownerId).eq("status", status))
        .take(10);
      for (const j of journals) {
        await ctx.db.patch("journals", j._id, { status: "deleting" });
        await ctx.scheduler.runAfter(0, internal.journals.purgeJournal, { journalId: j._id });
      }
    }
    for (const p of await ctx.db
      .query("patterns")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", args.ownerId))
      .take(100))
      await ctx.db.delete("patterns", p._id);
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", args.ownerId))
      .unique();
    if (profile) await ctx.db.delete("profiles", profile._id);
    return null;
  },
});

// ---- Running --------------------------------------------------------------------------------

export type CaseResult = {
  id: string;
  area: EvalCase["area"];
  title: string;
  passed: boolean;
  checks: Check[];
  durationMs: number;
  error?: string;
  ownerId: string;
  journalId: string;
  threadId: string | null;
};

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitIdle(ctx: ActionCtx, journalId: Id<"journals">, threadId: string) {
  const until = Date.now() + TURN_TIMEOUT_MS;
  while (Date.now() < until) {
    if (await ctx.runQuery(internal.evals.idle, { journalId, threadId })) return;
    await wait(POLL_MS);
  }
  throw new Error(`the reply took longer than ${TURN_TIMEOUT_MS / 1000}s`);
}

async function runCase(ctx: ActionCtx, c: EvalCase, runId: string, d: EvalDates, deadline: number): Promise<CaseResult> {
  const started = Date.now();
  const owner = `eval-${runId}-${c.id}`;
  const { journalId, ownerId } = await ctx.runMutation(internal.journals.devEnsureDefault, { owner });
  let threadId: string | null = null;
  const base = { id: c.id, area: c.area, title: c.title, ownerId, journalId, threadId };
  try {
    const csv = seedCsv(c.seed, d);
    if (csv) await runImport(ctx, journalId, csv, "eval.csv");
    await ctx.runMutation(internal.evals.seedNotesFor, { journalId, seed: c.seed, dates: d });
    const before = await ctx.runQuery(internal.evals.snapshot, { journalId });
    const facts: Facts = {
      allowedPaise: amountsInReview(await ctx.runQuery(internal.journalTools.reviewPeriod, { journalId, kind: "week", date: d.mon })),
    };
    const after: Snapshot[] = [];
    for (const turn of c.turns(d)) {
      if (Date.now() > deadline) throw new Error("the run ran out of time before this case finished");
      if ("say" in turn) {
        const sent: { threadId: string } = await ctx.runMutation(internal.chat.devSendMessage, {
          owner,
          journalId,
          prompt: turn.say,
          ...(threadId ? { threadId } : {}),
        });
        threadId = sent.threadId;
        await waitIdle(ctx, journalId, threadId);
      } else {
        await ctx.runMutation(internal.evals.decide, { journalId, kind: turn.kind, action: turn.card });
      }
      after.push(await ctx.runQuery(internal.evals.snapshot, { journalId, threadId: threadId ?? undefined }));
    }
    const checks = c.grade(after, before, d, facts);
    return { ...base, threadId, passed: checks.every((x) => x.pass), checks, durationMs: Date.now() - started };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    return { ...base, threadId, passed: false, checks: [], durationMs: Date.now() - started, error };
  }
}

function printReport(runId: string, model: string, results: CaseResult[]) {
  const lines = [`Vayu evals ${runId} (${model}): ${results.filter((r) => r.passed).length}/${results.length} cases passed`];
  for (const r of results) {
    const ok = r.checks.filter((x) => x.pass).length;
    lines.push(`${r.passed ? "PASS" : "FAIL"} ${r.area.padEnd(8)} ${r.id} (${ok}/${r.checks.length} checks, ${Math.round(r.durationMs / 1000)}s)`);
    if (r.error) lines.push(`     error: ${r.error}`);
    for (const x of r.checks.filter((x) => !x.pass)) lines.push(`     ✗ ${x.name}${x.detail ? `: ${x.detail}` : ""}`);
  }
  return lines.join("\n");
}

/** Run the evals (all cases, or the named ones). Admin-only: `npx convex run evals:run` on dev. */
export const run = internalAction({
  args: { cases: v.optional(v.array(v.string())), keep: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const unknown = (args.cases ?? []).filter((id) => !CASES.some((c) => c.id === id));
    if (unknown.length) throw new ConvexError({ code: "bad_request", message: `Unknown cases: ${unknown.join(", ")}` });
    const cases = args.cases ? CASES.filter((c) => args.cases!.includes(c.id)) : CASES;
    const runId = Date.now().toString(36);
    const model = chatModelId();
    const d = evalDates(todayIst());
    const deadline = Date.now() + RUN_BUDGET_MS;

    const results = await Promise.all(cases.map((c) => runCase(ctx, c, runId, d, deadline)));

    let sent = 0;
    for (const r of results)
      sent += +(await sendEvent("vayu_eval_case", "vayu-evals", {
        $process_person_profile: false,
        $ai_session_id: r.threadId ?? undefined,
        run_id: runId,
        case: r.id,
        area: r.area,
        passed: r.passed,
        checks_passed: r.checks.filter((x) => x.pass).length,
        checks_total: r.checks.length,
        failed_checks: r.checks.filter((x) => !x.pass).map((x) => x.name),
        errored: !!r.error,
        duration_ms: r.durationMs,
        model,
      }));
    const passed = results.filter((r) => r.passed).length;
    sent += +(await sendEvent("vayu_eval_run", "vayu-evals", {
      $process_person_profile: false,
      run_id: runId,
      model,
      cases_total: results.length,
      cases_passed: passed,
      failed_cases: results.filter((r) => !r.passed).map((r) => r.id),
      week_of: d.mon,
    }));

    const report = printReport(runId, model, results);
    console.log(report);
    if (!args.keep) for (const r of results) await ctx.runMutation(internal.evals.cleanup, { ownerId: r.ownerId });
    return { runId, model, passed, total: results.length, telemetryEventsSent: sent, report, results };
  },
});
