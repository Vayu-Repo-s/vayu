// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "@/convex/_generated/dataModel";
import type { JournalSetup, OnboardingState } from "@/lib/onboarding";
import type { OnboardingFlowProps } from "./OnboardingFlow";
import { OnboardingGate } from "./OnboardingGate";

const { query, mutation, importAction } = vi.hoisted(() => ({
  query: vi.fn(), mutation: vi.fn(), importAction: vi.fn(),
}));
vi.mock("convex/react", () => ({
  useQuery: query,
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) =>
    (args: unknown) => mutation(getFunctionName(ref), args),
  useAction: () => importAction,
}));
vi.mock("@/components/JournalContext", () => ({ useJournalId: () => "journal-A" }));
vi.mock("@/lib/browserAnalytics", () => ({ captureWebError: vi.fn() }));
let flow: OnboardingFlowProps;
vi.mock("./OnboardingFlow", async (original) => ({
  ...await original<typeof import("./OnboardingFlow")>(),
  OnboardingFlow: (props: OnboardingFlowProps) => {
    flow = props;
    return <span>Setup screen {props.draft.step}</span>;
  },
}));
const journalId = "journal-A" as Id<"journals">;
let state: OnboardingState;
let setup: JournalSetup;
let root: Root;
let host: HTMLDivElement;
function Workspace() {
  return <span>Workspace</span>;
}
const render = () => root.render(<OnboardingGate><Workspace /></OnboardingGate>);
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  state = {
    status: "in_progress", shouldOnboard: true, existingTrader: false,
    draft: { step: 4, journalId, answers: {}, updatedAt: 1 },
    startedAt: 1, completedAt: null, skippedAt: null,
    profile: {
      tradingStyle: null, instruments: null, focus: null,
      reflectionPrompt: { focus: null, question: "What stood out?" },
      reminder: { status: "off", weekdays: [], time: null, timezone: "Asia/Kolkata", delivery: "not_available" },
      saveMode: "ask", updatedAt: null,
    },
  };
  setup = {
    journalId, hasActivity: false,
    tradeLimit: { active: null, proposal: null, ruleText: "Counting rule" },
    lossLimit: { rupees: null, setAt: null, tracking: "unavailable", trackingNote: "Not tracked" },
  };
  query.mockImplementation((ref) => {
    const name = getFunctionName(ref);
    return name === "onboarding:get" ? state : setup;
  });
  mutation.mockResolvedValue("https://upload.example/u");
  importAction.mockResolvedValue({ status: "completed", counts: { inserted: 1 } });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ storageId: "storage-A" }) }));
  localStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => render());
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("resumes the new import step and saves later navigation with the eight-step API mapping", async () => {
  expect(flow.draft.step).toBe(3);
  await act(async () => flow.onChange({ ...flow.draft, step: 4, focus: "review_setups" }));
  expect(mutation).toHaveBeenCalledWith("onboarding:saveDraft", expect.objectContaining({
    step: 5, journalId, answers: expect.objectContaining({ focus: "review_setups" }),
  }));
  await act(async () => flow.onChange({ ...flow.draft, step: 7 }));
  expect(mutation).toHaveBeenCalledWith("onboarding:saveDraft", expect.objectContaining({ step: 8 }));
});

it("imports immediately, stays in onboarding after hasActivity changes, and keeps the report when revisiting", async () => {
  await act(async () => flow.tradeImport!.importFile(new File(["csv"], "trades.csv")));
  expect(importAction).toHaveBeenCalledWith({ journalId, storageId: "storage-A", fileName: "trades.csv" });
  expect(mutation.mock.calls.map(([name]) => name)).not.toContain("onboarding:complete");
  setup = { ...setup, hasActivity: true };
  state = { ...state, existingTrader: true };
  await act(async () => render());
  expect(host.textContent).toContain("Setup screen 3");
  await act(async () => flow.onChange({ ...flow.draft, step: 4 }));
  await act(async () => flow.onChange({ ...flow.draft, step: 3 }));
  expect(flow.tradeImport?.result).toMatchObject({ status: "completed" });
  expect(importAction).toHaveBeenCalledTimes(1);
});

it("skipping setup after importing opens the workspace without undoing the import", async () => {
  await act(async () => flow.tradeImport!.importFile(new File(["csv"], "trades.csv")));
  await act(async () => flow.onSkipSetup());
  expect(mutation).toHaveBeenCalledWith("onboarding:skip", {});
  expect(mutation.mock.calls.map(([name]) => name)).not.toContain("onboarding:complete");
  state = { ...state, shouldOnboard: false, status: "skipped", draft: null, skippedAt: 2 };
  setup = { ...setup, hasActivity: true };
  await act(async () => render());
  expect(host.textContent).toBe("Workspace");
  expect(importAction).toHaveBeenCalledTimes(1);
});

