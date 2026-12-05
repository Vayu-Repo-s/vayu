// @vitest-environment jsdom
import { act, StrictMode, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "@/convex/_generated/dataModel";
import { GettingStartedChecklistDialog } from "./GettingStartedChecklistDialog";
import { useGettingStartedChecklist } from "./useGettingStartedChecklist";

const { query, markShown, dismiss, billing, onStep } = vi.hoisted(() => ({
  query: vi.fn(),
  markShown: vi.fn(),
  dismiss: vi.fn(),
  billing: vi.fn(),
  onStep: vi.fn(),
}));
vi.mock("convex/react", () => ({
  useQuery: query,
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(ref) === "onboarding:checklistShown" ? markShown : dismiss,
}));
vi.mock("@/components/BillingProvider", () => ({ useBilling: billing }));

const journalId = "journal-A" as Id<"journals">;
const showPlan = vi.fn();
const initial = {
  steps: [
    { id: "trades", done: false, needsPro: false },
    { id: "chat", done: false, needsPro: false },
    { id: "rule", done: false, needsPro: false },
    { id: "review", done: false, needsPro: false },
  ],
  doneCount: 0,
  allDone: false,
  dismissed: false,
  visible: true,
  autoOpen: true,
};
let result: ReturnType<typeof useGettingStartedChecklist>;
let root: Root;
let host: HTMLDivElement;

function Probe({ available, canAutoOpen }: { available: boolean; canAutoOpen: boolean }) {
  const state = useGettingStartedChecklist({ journalId, available, canAutoOpen, onStep });
  useEffect(() => { result = state; }, [state]);
  return (
    <>
      {state.visible && <button onClick={() => state.onOpenChange(true)}>Getting started</button>}
      {state.checklist && (
        <GettingStartedChecklistDialog
          open={state.open}
          onOpenChange={state.onOpenChange}
          steps={state.checklist.steps}
          doneCount={state.checklist.doneCount}
          onStep={state.selectStep}
          onDismiss={() => void state.dismiss()}
          dismissing={state.dismissing}
          error={state.error}
        />
      )}
    </>
  );
}

function dialogButton(label: string) {
  return [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
    .find((button) => button.textContent?.includes(label));
}

async function render(available = true, canAutoOpen = true) {
  await act(async () => root.render(
    <StrictMode><Probe available={available} canAutoOpen={canAutoOpen} /></StrictMode>,
  ));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  billing.mockReturnValue({ access: "unrestricted", showPlan, planOpen: false });
  query.mockReturnValue(initial);
  markShown.mockResolvedValue(null);
  dismiss.mockResolvedValue(null);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("opens automatically once, records the journal, and can be reopened manually", async () => {
  await render();
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  const labels = [...document.querySelectorAll('[role="dialog"] ol li button')]
    .map((button) => button.textContent?.trim());
  expect(labels).toEqual([
    expect.stringContaining("Bring your trades"),
    expect.stringContaining("Ask Vayu about a trade"),
    expect.stringContaining("Set a trade limit or rule"),
    expect.stringContaining("Get your first review"),
  ]);
  expect(markShown).toHaveBeenCalledExactlyOnceWith({ journalId });
  await act(async () => dialogButton("Not now")!.click());
  await render();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => host.querySelector("button")?.click());
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(markShown).toHaveBeenCalledTimes(1);
});

it("skips the query and does not open during onboarding, then opens after it", async () => {
  await render(false, false);
  expect(query).toHaveBeenLastCalledWith(expect.anything(), "skip");
  expect(host.textContent).toBe("");
  expect(markShown).not.toHaveBeenCalled();
  await render();
  expect(result.open).toBe(true);
  expect(markShown).toHaveBeenCalledExactlyOnceWith({ journalId });
});

it("hides the entry and closes the dialog after a saved dismissal", async () => {
  await render();
  await act(async () => dialogButton("Dismiss checklist")!.click());
  expect(dismiss).toHaveBeenCalledExactlyOnceWith({ journalId });
  expect(host.textContent).toBe("");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it.each([
  { dismissed: true, allDone: false },
  { dismissed: false, allDone: true },
])("hides the entry when the server reports %o", async (status) => {
  query.mockReturnValue({ ...initial, ...status, visible: false, autoOpen: false });
  await render();
  expect(host.textContent).toBe("");
  expect(markShown).not.toHaveBeenCalled();
});

it("runs an available chat action and allows reactive progress to update", async () => {
  await render();
  await act(async () => dialogButton("Ask Vayu about a trade")!.click());
  expect(onStep).toHaveBeenCalledExactlyOnceWith("chat");
  expect(showPlan).not.toHaveBeenCalled();
  query.mockReturnValue({
    ...initial,
    autoOpen: false,
    doneCount: 1,
    steps: initial.steps.map((step) => ({ ...step, done: step.id === "chat" })),
  });
  await render();
  expect(result.checklist?.doneCount).toBe(1);
  await act(async () => host.querySelector("button")!.click());
  expect(document.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("1");
  expect(dialogButton("Ask Vayu about a trade")).toBeUndefined();
});

it("keeps the entry and shows a retryable error if dismissal fails", async () => {
  dismiss.mockRejectedValueOnce(new Error("offline"));
  await render();
  await act(async () => dialogButton("Dismiss checklist")!.click());
  expect(result.visible).toBe(true);
  expect(result.open).toBe(true);
  expect(result.error).toContain("Try again");
  await act(async () => dialogButton("Dismiss checklist")!.click());
  expect(result.visible).toBe(false);
});
