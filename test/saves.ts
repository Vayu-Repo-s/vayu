// Test helper: put traders in "Save automatically" mode (backend.md §7.18), so tests of what the agent's write tools
// do don't stop at the approval card that the default "Ask before saving" mode shows.

import { TEST_OWNERS } from "./access";

type Runner = { run: <T>(fn: (ctx: any) => Promise<T>) => Promise<T> }; // eslint-disable-line @typescript-eslint/no-explicit-any

export async function withAutoSave(t: Runner, owners: string[] = TEST_OWNERS): Promise<void> {
  await t.run(async (ctx) => {
    for (const ownerId of owners) {
      const p = await ctx.db.query("profiles").withIndex("by_ownerId", (q: any) => q.eq("ownerId", ownerId)).unique(); // eslint-disable-line @typescript-eslint/no-explicit-any
      if (p) await ctx.db.patch("profiles", p._id, { saveMode: "auto" });
      else await ctx.db.insert("profiles", { ownerId, saveMode: "auto", onboarding: { status: "not_started" }, updatedAt: Date.now() });
    }
  });
}
