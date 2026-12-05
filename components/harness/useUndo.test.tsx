// @vitest-environment jsdom
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConvexError } from "convex/values";
import type { Id } from "@/convex/_generated/dataModel";
import { useUndo, type UndoStatus } from "./useUndo";

let journalId = "journal-A";
let rows: UndoStatus[] | undefined;
const mutate = vi.fn();
const refresh = vi.fn();
const query = vi.fn();
vi.mock("convex/react", () => ({
  useQuery: (_ref: unknown, args: unknown) => { query(args); return rows; },
  useMutation: () => mutate,
}));
vi.mock("@/components/JournalContext", () => ({ useJournalId: () => journalId }));
vi.mock("@/components/DashboardCloudProvider", () => ({ useDashboardRuntime: () => ({ triggerDataRefresh: refresh }) }));

let host: HTMLDivElement;
let root: Root;
let hook: ReturnType<typeof useUndo>;
function Probe({ id = "undo-A" }) {
  const current = useUndo(id);
  useLayoutEffect(() => { hook = current; });
  return null;
}
async function render(id = "undo-A") {
  await act(async () => root.render(createElement(Probe, { id })));
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  journalId = "journal-A";
  rows = [{ undoId: "undo-A" as Id<"undoableWrites">, state: "available", summary: "a trade", expiresAt: 2000, undoneAt: null, reason: null }];
  mutate.mockReset(); refresh.mockReset(); query.mockReset();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); vi.useRealTimers();
});

describe("direct-save Undo", () => {
  it("expires without a database update and refuses a stale click", async () => {
    await render();
    expect(query).toHaveBeenCalledWith({ journalId: "journal-A", undoIds: ["undo-A"] });
    expect(hook.status?.state).toBe("available");
    await act(async () => vi.advanceTimersByTime(1000));
    expect(hook.status?.state).toBe("expired");
    await act(async () => hook.undo());
    expect(mutate).not.toHaveBeenCalled();
  });

  it("blocks duplicate requests, preserves backend conflict messages, and allows retry", async () => {
    let reject: (error: unknown) => void = () => {};
    mutate.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await render();
    let request: Promise<void>;
    await act(async () => { request = hook.undo(); void hook.undo(); });
    expect(hook.pending).toBe(true);
    expect(mutate).toHaveBeenCalledTimes(1);
    await act(async () => { reject(new ConvexError({ code: "undo_conflict", message: "This trade was changed after it was saved." })); await request; });
    expect(hook.error).toBe("This trade was changed after it was saved.");
    expect(hook.pending).toBe(false);
    expect(refresh).not.toHaveBeenCalled();
    mutate.mockResolvedValueOnce({ undoneAt: 1100 });
    await act(async () => hook.undo());
    expect(hook.error).toBeNull();
    expect(hook.status?.state).toBe("undone");
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(mutate).toHaveBeenLastCalledWith({ journalId: "journal-A", undoId: "undo-A" });
    await act(async () => hook.undo());
    expect(mutate).toHaveBeenCalledTimes(2);
  });

  it("reacts to conflicts and never offers Undo for missing or foreign records", async () => {
    await render();
    rows = rows?.map((row) => ({ ...row, state: "conflict", reason: "Already matched to a broker fill." }));
    await render();
    expect(hook.status?.reason).toBe("Already matched to a broker fill.");
    await act(async () => hook.undo());
    expect(mutate).not.toHaveBeenCalled();
    rows = [];
    await render();
    expect(hook.loading).toBe(false);
    expect(hook.status).toBeUndefined();
  });

  it("does not leak a completed write or its error across journal or write switches", async () => {
    mutate.mockResolvedValue({ undoneAt: 1100 });
    await render();
    await act(async () => hook.undo());
    journalId = "journal-B"; rows = undefined;
    await render("undo-B");
    expect(hook.status).toBeUndefined();
    expect(hook.loading).toBe(true);
    expect(hook.error).toBeNull();
    expect(hook.pending).toBe(false);
  });
});
