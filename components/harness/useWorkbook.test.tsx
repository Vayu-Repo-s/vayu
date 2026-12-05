// @vitest-environment jsdom
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConvexError } from "convex/values";
import type { Id } from "@/convex/_generated/dataModel";

const downloadAction = vi.fn();
const fetchFile = vi.fn();
const createObjectURL = vi.fn();
const revokeObjectURL = vi.fn();
const reportError = vi.fn();
vi.mock("@/lib/browserAnalytics", () => ({ captureWebError: (...args: unknown[]) => reportError(...args) }));
vi.mock("convex/react", () => ({ useAction: () => downloadAction, useQuery: () => undefined }));
vi.mock("@/components/JournalContext", () => ({ useJournalId: () => "journal-A" }));

import { useWorkbook, workbookIdOf, workbookPath } from "./useWorkbook";

describe("workbook links and tool results", () => {
  it("uses successful evidence and leaves clarification and failure rows visible", () => {
    expect(workbookIdOf({ state: "output-available", output: { status: "created", workbookId: "w1" } })).toBe("w1");
    expect(workbookIdOf({ state: "input-available", output: { workbookId: "w1" } })).toBeNull();
    expect(workbookIdOf({ state: "output-available", output: { status: "needs_choice", workbookId: "w1" } })).toBeNull();
    expect(workbookIdOf({ state: "output-available", output: { error: "Unavailable" } })).toBeNull();
    expect(workbookPath("j1" as Id<"journals">, "w1" as Id<"workbooks">)).toBe("/?journal=j1&workbook=w1");
  });
});

let host: HTMLDivElement;
let root: Root;
let hook: ReturnType<typeof useWorkbook>;
function Probe() {
  const current = useWorkbook("workbook-A" as Id<"workbooks">);
  useLayoutEffect(() => { hook = current; });
  return createElement("p", null, current.downloadError);
}

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  downloadAction.mockReset();
  reportError.mockReset();
  vi.useFakeTimers();
  fetchFile.mockReset();
  createObjectURL.mockReset();
  revokeObjectURL.mockReset();
  vi.stubGlobal("fetch", fetchFile);
  vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(Probe)));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Excel downloads", () => {
  it("generates a fresh file each click and scopes every request to the journal", async () => {
    const clicked: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this.href);
      expect(this.download).toBe("orb.xlsx");
    });
    downloadAction.mockResolvedValueOnce({ url: "https://files.test/one", filename: "orb.xlsx" })
      .mockResolvedValueOnce({ url: "https://files.test/two", filename: "orb.xlsx" });
    const file = new Blob(["xlsx bytes"]);
    fetchFile.mockResolvedValue({ ok: true, blob: async () => file });
    createObjectURL.mockReturnValueOnce("blob:https://vayu.test/one").mockReturnValueOnce("blob:https://vayu.test/two");
    await act(async () => hook.download());
    await act(async () => hook.download());
    expect(clicked).toEqual(["blob:https://vayu.test/one", "blob:https://vayu.test/two"]);
    expect(fetchFile.mock.calls).toEqual([["https://files.test/one"], ["https://files.test/two"]]);
    expect(createObjectURL).toHaveBeenCalledWith(file);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(revokeObjectURL.mock.calls).toEqual([["blob:https://vayu.test/one"], ["blob:https://vayu.test/two"]]);
    expect(downloadAction).toHaveBeenNthCalledWith(1, { journalId: "journal-A", workbookId: "workbook-A" });
    expect(downloadAction).toHaveBeenCalledTimes(2);
    expect(document.querySelector("a")).toBeNull();
  });

  it("leaves the page open and allows a retry when fetching the file fails", async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click");
    downloadAction.mockResolvedValue({ url: "https://files.test/expired", filename: "orb.xlsx" });
    fetchFile.mockResolvedValue({ ok: false });
    await act(async () => hook.download());
    expect(click).not.toHaveBeenCalled();
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(hook.downloading).toBe(false);
    expect(host.textContent).toBeTruthy();
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), "export");
  });

  it("prevents duplicate in-flight requests and shows an actionable failure", async () => {
    let reject: (reason: unknown) => void = () => {};
    downloadAction.mockReturnValue(new Promise((_, fail) => { reject = fail; }));
    let request: Promise<void>;
    await act(async () => {
      request = hook.download();
      void hook.download();
    });
    expect(hook.downloading).toBe(true);
    expect(downloadAction).toHaveBeenCalledTimes(1);
    await act(async () => {
      reject(new ConvexError({ message: "Workbook no longer exists." }));
      await request;
    });
    expect(hook.downloading).toBe(false);
    expect(host.textContent).toBe("Workbook no longer exists.");
  });
});
