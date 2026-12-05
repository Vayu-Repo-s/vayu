/// <reference types="vite/client" />
// The AI access seam (lib/access.ts, backend.md §7.10), tested against a fake plan provider: without one every AI
// feature is open; with one, its answer decides, and a new trader's first journal is announced to it once.
import agentTest from "@convex-dev/agent/test";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Access, PlanProvider } from "./lib/access";
import schema from "./schema";
import { inJournal, journalOf } from "../test/journalClient";

const fake = vi.hoisted(() => ({
  installed: false,
  access: "free" as Access,
  firstJournals: [] as string[],
}));
vi.mock("./plans/provider", () => ({
  get plans(): PlanProvider | null {
    if (!fake.installed) return null;
    return {
      access: async () => fake.access,
      onFirstJournal: async (_ctx, ownerId) => {
        fake.firstJournals.push(ownerId);
      },
    };
  },
}));

const modules = import.meta.glob("./**/*.ts");

function setup() {
  const t = convexTest(schema, modules);
  agentTest.register(t);
  const asA = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_a", tokenIdentifier: "https://clerk.test|user_a" }));
  const asB = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_b", tokenIdentifier: "https://clerk.test|user_b" }));
  return { t, asA, asB };
}

async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
    return undefined;
  } catch (e) {
    return e instanceof ConvexError ? (e.data as { code: string }).code : "thrown";
  }
}

beforeEach(() => {
  fake.installed = false;
  fake.access = "free";
  fake.firstJournals = [];
});

describe("without a plan provider (open-source build)", () => {
  test("every AI feature is open and nothing is marked as needing Pro", async () => {
    const { t, asA } = setup();
    const journalId = await journalOf(asA);
    expect(await codeOf(asA.mutation(api.chat.sendMessage, { prompt: "How did today go?" }))).toBeUndefined();
    expect(await codeOf(asA.mutation(api.chat.requestReview, { kind: "day", date: "2026-11-25" }))).toBeUndefined();
    expect(await t.query(internal.access.hasAi, { ownerId: "https://clerk.test|user_a" })).toBe(true);
    const checklist = await asA.query(api.onboarding.checklist, { journalId });
    expect(checklist.steps.every((s) => !s.needsPro)).toBe(true);
  });

  test("another trader still can't use someone else's journal", async () => {
    const { asA, asB } = setup();
    const journalId = await journalOf(asA);
    expect(await codeOf(asB.mutation(api.chat.sendMessage, { journalId, prompt: "hi" }))).toBe("not_found");
  });
});

describe("with a plan provider (hosted Vayu)", () => {
  test("free is refused with payment_required; trial and pro may use AI", async () => {
    fake.installed = true;
    const { t, asA } = setup();
    const journalId = await journalOf(asA);
    expect(await codeOf(asA.mutation(api.chat.sendMessage, { prompt: "How did today go?" }))).toBe("payment_required");
    expect(await codeOf(asA.mutation(api.chat.requestReview, { kind: "day", date: "2026-11-25" }))).toBe("payment_required");
    expect(await t.query(internal.access.hasAi, { ownerId: "https://clerk.test|user_a" })).toBe(false);
    expect((await asA.query(api.onboarding.checklist, { journalId })).steps.filter((s) => s.needsPro).map((s) => s.id)).toEqual([
      "chat",
      "review",
    ]);

    for (const access of ["trial", "pro"] as const) {
      fake.access = access;
      expect(await codeOf(asA.mutation(api.chat.sendMessage, { prompt: `As ${access}` }))).toBeUndefined();
    }
  });

  test("a new trader's first journal is announced once", async () => {
    fake.installed = true;
    const { asA } = setup();
    await asA.mutation(api.journals.ensureDefault, {});
    await asA.mutation(api.journals.ensureDefault, {});
    expect(fake.firstJournals).toEqual(["https://clerk.test|user_a"]);
  });
});
