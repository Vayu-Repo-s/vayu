// Telemetry seam (backend.md §8). Product events, handled-error reports and AI traces all go through this module
// to one sink, `convex/telemetry/sink.ts`. The open-source build ships a sink that is `null`, so nothing is sent and
// nothing is configured. A deployment that wants telemetry replaces only that file (Vayu's hosted service plugs in
// its own there). Callers never name a vendor.
//
// Privacy contract every sink must keep:
// - product events carry counts, kinds, sources and booleans only: never trade rows, note text, prompts, replies or
//   broker statements;
// - error reports carry the error type, code, flow, function and stack frames, never the error message (it can quote
//   what the trader typed);
// - AI traces never include prompts, completions, tool arguments or tool results.

import type { Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import type { MutationCtx } from "../_generated/server";
import { sink } from "../telemetry/sink";

export type TelemetryEvent =
  | "tradebook_imported"
  | "trade_logged"
  | "note_added"
  | "week_review_opened"
  | "review_requested"
  | "reflection_saved"
  | "proposal_decided"
  | "write_undone";

export type TelemetryProps = Record<string, string | number | boolean | null>;

/** The key flows whose handled failures are reported, plus "test" for a sink's own alert check. */
export type ErrorFlow = "chat" | "import" | "export" | "reminder" | "test";

export type ErrorContext = {
  flow: ErrorFlow;
  /** The Convex function, e.g. "chat:generateReply". */
  fn: string;
  /** The person (telemetryUserId); omitted = a backend-only report with no person. */
  userId?: string;
  /** A stable code when the error has none of its own, e.g. "push_failed". */
  code?: string;
  handled?: boolean;
};

/** What a deployment plugs in at `convex/telemetry/sink.ts`. Every method must never throw. */
export type TelemetrySink = {
  /** False when the sink's own configuration (keys, host) is missing: then nothing is scheduled or sent. */
  enabled(): boolean;
  /** Deliver one product event from an action. Returns whether it was delivered. */
  event(name: string, userId: string, properties: Record<string, unknown>, timestamp: number): Promise<boolean>;
  /** Report one handled error from an action. */
  exception(err: unknown, context: ErrorContext): Promise<void>;
  /** Flush buffered AI traces at the end of a chat reply. */
  flushAi(): Promise<void>;
};

export function telemetryEnabled(): boolean {
  return sink !== null && sink.enabled();
}

/**
 * The telemetry person for a journal owner: the Clerk user id (the part of `tokenIdentifier` after "|"), so backend
 * events join the web app's identified user. Dev smoke owners keep their full id.
 */
export function telemetryUserId(ownerId: string): string {
  if (ownerId.startsWith("dev-smoke|")) return ownerId;
  const i = ownerId.lastIndexOf("|");
  return i === -1 ? ownerId : ownerId.slice(i + 1);
}

/**
 * Record `event` for the journal's owner once this mutation commits: it is scheduled from inside the mutation, and
 * Convex drops scheduled functions when a mutation rolls back (including the save-card dry runs). A no-op without a
 * sink.
 */
export async function track(ctx: MutationCtx, journalId: Id<"journals">, event: TelemetryEvent, props: TelemetryProps = {}) {
  if (!telemetryEnabled()) return;
  const journal = await ctx.db.get("journals", journalId);
  if (!journal) return;
  await ctx.scheduler.runAfter(0, internal.telemetry.capture.capture, {
    event,
    userId: telemetryUserId(journal.ownerId),
    properties: { ...props, journal_id: journalId },
    timestamp: Date.now(),
  });
}

/** After a proposal's status changed: record the trader's decision (superseded cards aren't decisions). */
export async function trackProposalDecision(ctx: MutationCtx, proposalId: Id<"proposals">) {
  const p = await ctx.db.get("proposals", proposalId);
  if (!p || (p.status !== "approved" && p.status !== "declined")) return;
  const d = p.details;
  const edited = !!p.editedFrom || (d.kind === "save" && d.items.some((i) => i.skipped || i.originalText !== undefined));
  await track(ctx, p.journalId, "proposal_decided", {
    kind: d.kind,
    decision: p.status,
    via: p.decidedVia ?? null,
    edited,
    ...(d.kind === "save" ? { items: d.items.length, skipped: d.items.filter((i) => i.skipped).length } : {}),
  });
}

/** Send one event right away from an action (e.g. eval results). False when there is no sink or delivery failed. */
export async function sendEvent(name: string, userId: string, properties: Record<string, unknown>, timestamp = Date.now()): Promise<boolean> {
  if (!telemetryEnabled()) return false;
  return sink!.event(name, userId, properties, timestamp);
}

/** Report one handled error from an action. Never throws; a no-op without a sink. */
export async function reportError(err: unknown, c: ErrorContext): Promise<void> {
  if (!telemetryEnabled()) return;
  await sink!.exception(err, c);
}

/** Flush AI traces at the end of a chat reply. Never throws. */
export async function flushAiTelemetry(): Promise<void> {
  if (!telemetryEnabled()) return;
  await sink!.flushAi();
}

export { errorCode, isExpected } from "./errorCodes";
