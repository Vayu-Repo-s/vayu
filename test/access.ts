// Test helper: give traders Vayu AI access, so tests of AI features (chat, reviews, dashboards) pass the access
// check (convex/lib/access.ts). Hosted Vayu: an active trial. Open-source build (no plan provider): nothing to do.

type Runner = { run: <T>(fn: (ctx: any) => Promise<T>) => Promise<T> }; // eslint-disable-line @typescript-eslint/no-explicit-any

export const TEST_OWNERS = ["https://clerk.test|user_a", "https://clerk.test|user_b"];

export async function withAiAccess(t: Runner, owners: string[] = TEST_OWNERS): Promise<void> {
  void t; void owners;
}
