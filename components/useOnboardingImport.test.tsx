// @vitest-environment jsdom
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "@/convex/_generated/dataModel";
import { captureWebError } from "@/lib/browserAnalytics";
import {
  useOnboardingImport,
  type OnboardingImportController,
  type OnboardingImportResult,
} from "./useOnboardingImport";

const uploadUrl = vi.fn();
const importFile = vi.fn();
const fetchMock = vi.fn();
vi.mock("convex/react", () => ({
  useMutation: () => uploadUrl,
  useAction: () => importFile,
}));
vi.mock("@/lib/browserAnalytics", () => ({ captureWebError: vi.fn() }));

const result: OnboardingImportResult = {
  id: "import-1" as Id<"imports">,
  broker: "zerodha",
  fileName: "trades.CSV",
  startedAt: 1,
  completedAt: 2,
  status: "completed",
  error: null,
  counts: {
    rows: 5, inserted: 2, updated: 1, unchanged: 1,
    duplicateRowsInFile: 1, invalidRows: 0, mergedEntries: 0, questions: 0,
  },
  rowErrors: [],
  tradingDates: ["2026-12-01"],
};
const csv = () => new File(["symbol,price\nINFY,1500"], "trades.CSV", { type: "text/csv" });
let hook: OnboardingImportController;
let root: Root;
let host: HTMLDivElement;
function Probe() {
  const current = useOnboardingImport("journal-A" as Id<"journals">);
  useLayoutEffect(() => { hook = current; });
  return null;
}
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  uploadUrl.mockReset().mockResolvedValue("https://upload.example/u");
  importFile.mockReset().mockResolvedValue(result);
  fetchMock.mockReset().mockResolvedValue({ ok: true, json: async () => ({ storageId: "storage-A" }) });
  vi.stubGlobal("fetch", fetchMock);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Probe />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("uploads to storage and imports immediately into the selected journal, without a chat session", async () => {
  const file = csv();
  await act(async () => hook.importFile(file));
  expect(uploadUrl).toHaveBeenCalledWith({});
  expect(fetchMock).toHaveBeenCalledWith("https://upload.example/u", {
    method: "POST", headers: { "Content-Type": "text/csv" }, body: file,
  });
  expect(importFile).toHaveBeenCalledWith({ journalId: "journal-A", storageId: "storage-A", fileName: "trades.CSV" });
  expect(hook).toMatchObject({ phase: "idle", fileName: "trades.CSV", error: null, result });
});

it("exposes upload and import stages and ignores a second selection while busy", async () => {
  let finishUpload!: (response: unknown) => void;
  let finishImport!: (value: OnboardingImportResult) => void;
  fetchMock.mockReturnValue(new Promise((resolve) => { finishUpload = resolve; }));
  importFile.mockReturnValue(new Promise((resolve) => { finishImport = resolve; }));
  let pending!: Promise<void>;
  await act(async () => { pending = hook.importFile(csv()); });
  expect(hook.phase).toBe("uploading");
  await act(async () => hook.importFile(csv()));
  expect(uploadUrl).toHaveBeenCalledTimes(1);
  await act(async () => { finishUpload({ ok: true, json: async () => ({ storageId: "s" }) }); });
  expect(hook.phase).toBe("importing");
  await act(async () => { finishImport(result); await pending; });
  expect(hook.phase).toBe("idle");
  expect(hook.result).toEqual(result);
});

it("rejects non-CSV and empty files before uploading", async () => {
  for (const file of [new File(["data"], "trade.xlsx"), new File([], "empty.csv")]) {
    await act(async () => hook.importFile(file));
    expect(hook.error).toContain("Zerodha tradebook CSV");
  }
  expect(uploadUrl).not.toHaveBeenCalled();
});

it("reports upload failures, never imports a bad upload, and allows a retry", async () => {
  fetchMock.mockResolvedValueOnce({ ok: false });
  await act(async () => hook.importFile(csv()));
  expect(hook.error).toContain("didn't upload");
  expect(hook.phase).toBe("idle");
  expect(importFile).not.toHaveBeenCalled();
  expect(captureWebError).toHaveBeenCalledWith(expect.any(Error), "import");
  await act(async () => hook.importFile(csv()));
  expect(hook.result).toEqual(result);
  expect(hook.error).toBeNull();
});

it("handles an invalid upload response and a rejected import without losing retry access", async () => {
  fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({}) });
  await act(async () => hook.importFile(csv()));
  expect(importFile).not.toHaveBeenCalled();
  expect(hook.error).toContain("didn't upload");
  importFile.mockRejectedValueOnce(new Error("Connection interrupted"));
  await act(async () => hook.importFile(csv()));
  expect(hook).toMatchObject({ phase: "idle", error: "Connection interrupted", result: null });
});

it("preserves failed and partial import reports for the UI instead of treating them as upload errors", async () => {
  const failed = { ...result, status: "failed" as const, error: "Missing trade_id column" };
  importFile.mockResolvedValueOnce(failed);
  await act(async () => hook.importFile(csv()));
  expect(hook.result).toEqual(failed);
  expect(hook.error).toBeNull();
  const partial = { ...result, counts: { ...result.counts, invalidRows: 1 }, rowErrors: [{ rowNumber: 4, message: "Invalid price" }] };
  importFile.mockResolvedValueOnce(partial);
  await act(async () => hook.importFile(csv()));
  expect(hook.result).toEqual(partial);
});
