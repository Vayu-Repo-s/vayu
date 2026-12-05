// AI access seam (backend.md §7.10). Vayu AI features (new chat replies, AI reviews, dashboard builds and edits,
// agent-made workbooks) ask this module whether a trader may use them. It asks one plan provider,
// `convex/plans/provider.ts`. The open-source build ships no provider (`null`): every AI feature is open to every
// signed-in trader and there are no plans. Vayu's hosted service plugs in its billing (Free, Pro, trial) there.
// Callers never name a payment vendor.

import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { plans } from "../plans/provider";

export type Access = "free" | "trial" | "pro";

/** What a deployment plugs in at `convex/plans/provider.ts`. */
export type PlanProvider = {
  /** The trader's plan right now, from server state only (never from client params). */
  access(ctx: QueryCtx, ownerId: string): Promise<Access>;
  /** Called once when a new trader's first journal is created (e.g. to start a trial). */
  onFirstJournal(ctx: MutationCtx, ownerId: string): Promise<void>;
};

/** True when a plan provider is installed, i.e. some features can need a paid plan. */
export function plansEnabled(): boolean {
  return plans !== null;
}

/** Whether the trader may use Vayu AI. Always true without a plan provider. */
export async function hasAiAccess(ctx: QueryCtx, ownerId: string): Promise<boolean> {
  if (!plans) return true;
  return (await plans.access(ctx, ownerId)) !== "free";
}

export const PAYMENT_REQUIRED_MESSAGE = "Vayu AI is part of Pro. Upgrade to keep using it.";

export function paymentRequired(): never {
  throw new ConvexError({ code: "payment_required", message: PAYMENT_REQUIRED_MESSAGE });
}

/** Throws payment_required unless the trader may use Vayu AI. */
export async function requireAi(ctx: QueryCtx, ownerId: string): Promise<void> {
  if (!(await hasAiAccess(ctx, ownerId))) paymentRequired();
}

/** After a new trader's first journal is created. A no-op without a plan provider. */
export async function onFirstJournal(ctx: MutationCtx, ownerId: string): Promise<void> {
  if (plans) await plans.onFirstJournal(ctx, ownerId);
}
