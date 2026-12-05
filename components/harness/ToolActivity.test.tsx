// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "@/convex/_generated/dataModel";
import type { useUndo } from "./useUndo";
import type { ToolRow } from "./toolRowsView";

const mockUndo = vi.fn<typeof useUndo>();
vi.mock("./useUndo", () => ({ useUndo: (id: string) => mockUndo(id) }));
vi.mock("./useToolEvidence", () => ({
  useToolEvidence: () => ({ empty: true, days: [], executions: [], notes: [] }),
}));
import { ToolActivity } from "./ToolActivity";

let host: HTMLDivElement;
let root: Root;
let state: ReturnType<typeof useUndo>;
const undo = vi.fn(async () => {});
function row(overrides: Partial<ToolRow> = {}): ToolRow {
  return {
    kind: "write", status: "done", label: "Saved note", hidden: false, error: null,
    evidence: { proposalId: null, executionIds: [], noteIds: [], dates: [], undoId: "undo-1" },
    ...overrides,
  };
}
async function render(value = row()) {
  await act(async () => root.render(createElement(ToolActivity, { rows: [{ key: "save-1", row: value }], line: null })));
}
function action() {
  return host.querySelector<HTMLButtonElement>('button[aria-label="Undo Saved note"]');
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  state = {
    status: { undoId: "undo-1" as Id<"undoableWrites">, state: "available", summary: "Saved note", expiresAt: Date.now() + 600_000, undoneAt: null, reason: null },
    loading: false, pending: false, error: null, undo,
  };
  mockUndo.mockImplementation(() => state);
  mockUndo.mockClear();
  undo.mockClear();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
describe("tool row Undo", () => {
  it("keeps legacy rows unchanged and never calls Undo for missing ids or unsuccessful saves", async () => {
    await render(row({ evidence: { proposalId: null, executionIds: [], noteIds: [], dates: [] } }));
    expect(host.textContent).toBe("Saved note");
    expect(mockUndo).not.toHaveBeenCalled();
    await render(row({ status: "running" }));
    expect(mockUndo).not.toHaveBeenCalled();
    await render(row({ status: "failed" }));
    expect(mockUndo).not.toHaveBeenCalled();
  });
  it("offers no active Undo before status loads", async () => {
    state = { ...state, loading: true, status: undefined };
    await render();
    expect(action()).toBeNull();
    expect(host.textContent).toContain("Checking Undo");
  });
  it("shows unavailable for a loaded missing record", async () => {
    state = { ...state, loading: false, status: undefined };
    await render();
    expect(action()).toBeNull();
    expect(host.textContent).toContain("Undo unavailable");
    expect(host.textContent).not.toContain("Checking Undo");
  });
  it("isolates a query error to Undo and recovers for a different save", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mockUndo.mockImplementation(() => { throw new Error("Unavailable query"); });
      await render();
      expect(host.textContent).toContain("Saved note");
      expect(host.textContent).toContain("Undo unavailable");
      expect(action()).toBeNull();
      mockUndo.mockImplementation(() => state);
      await render(row({ evidence: { proposalId: null, executionIds: [], noteIds: [], dates: [], undoId: "undo-2" } }));
      expect(action()).not.toBeNull();
    } finally {
      consoleError.mockRestore();
    }
  });
  it("labels Undo with the save summary and keeps it separate from evidence", async () => {
    await render(row({ evidence: { proposalId: null, executionIds: [], noteIds: [], dates: ["2026-12-02"], undoId: "undo-1" } }));
    const disclosure = host.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
    expect(action()).not.toBeNull();
    expect(disclosure.contains(action())).toBe(false);
    await act(async () => action()!.click());
    expect(undo).toHaveBeenCalledOnce();
    expect(disclosure.getAttribute("aria-expanded")).toBe("false");
    await act(async () => disclosure.click());
    expect(disclosure.getAttribute("aria-expanded")).toBe("true");
    expect(undo).toHaveBeenCalledOnce();
  });
  it("keeps button focus while busy and blocks repeat activation", async () => {
    await render();
    const button = action()!;
    button.focus();
    state = { ...state, pending: true };
    await render();
    expect(document.activeElement).toBe(button);
    expect(button.disabled).toBe(false);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.textContent).toBe("Undoing…");
    await act(async () => button.click());
    expect(undo).not.toHaveBeenCalled();
    state = { ...state, status: { ...state.status!, state: "expired" } };
    await render();
    expect(document.activeElement).toBe(button);
    expect(button.textContent).toBe("Undoing…");
  });
  it("announces durable Undone without offering the action", async () => {
    state = { ...state, status: { ...state.status!, state: "undone", undoneAt: Date.now() } };
    await render();
    expect(action()).toBeNull();
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Undone");
  });
  it.each(["expired", "conflict"] as const)("shows the %s reason without an action", async (value) => {
    state = { ...state, status: { ...state.status!, state: value, reason: "This save can no longer be undone." } };
    await render();
    expect(action()).toBeNull();
    expect(host.textContent).toContain("This save can no longer be undone.");
  });
  it("retains available Undo for retry and displays the failure inline", async () => {
    state = { ...state, error: "Connection interrupted. Try again." };
    await render();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(state.error);
    await act(async () => action()!.click());
    expect(undo).toHaveBeenCalledOnce();
  });
});
