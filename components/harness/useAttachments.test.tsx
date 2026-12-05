// @vitest-environment jsdom
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  classifyFile,
  filesFromTransfer,
  formatFileSize,
  importLine,
  useAttachments,
  type AttachmentsState,
} from "./useAttachments";

const generateUploadUrl = vi.fn();
vi.mock("convex/react", () => ({
  useMutation: () => generateUploadUrl,
  useQuery: () => undefined,
}));
vi.mock("@/components/JournalContext", () => ({ useJournalId: () => "journal-A" }));
vi.mock("@/lib/browserAnalytics", () => ({ captureWebError: vi.fn() }));

let host: HTMLDivElement;
let root: Root;
let hook: AttachmentsState;
function Probe() {
  const current = useAttachments();
  useLayoutEffect(() => {
    hook = current;
  });
  return null;
}
const file = (name: string, type: string, bytes = 10) =>
  new File([new Uint8Array(bytes)], name, { type });
const fetchMock = vi.fn();
const settle = () => act(async () => { await Promise.resolve(); });

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  generateUploadUrl.mockReset().mockResolvedValue("https://upload.example/u");
  let n = 0;
  fetchMock.mockReset().mockImplementation(async () => ({
    ok: true,
    json: async () => ({ storageId: `storage-${(n += 1)}` }),
  }));
  vi.stubGlobal("fetch", fetchMock);
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(Probe)));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("file rules", () => {
  it("classifies images, PDFs and CSVs, including a CSV with a Windows or empty type", () => {
    expect(classifyFile({ name: "a.png", type: "image/png" })).toEqual({ kind: "image", mimeType: "image/png" });
    expect(classifyFile({ name: "a.pdf", type: "application/pdf" })?.kind).toBe("pdf");
    expect(classifyFile({ name: "t.CSV", type: "application/vnd.ms-excel" })).toEqual({ kind: "csv", mimeType: "text/csv" });
    expect(classifyFile({ name: "t.csv", type: "" })?.mimeType).toBe("text/csv");
    expect(classifyFile({ name: "a.svg", type: "image/svg+xml" })).toBeNull();
    expect(classifyFile({ name: "a.xlsx", type: "application/vnd.ms-excel" })).toBeNull();
  });

  it("formats sizes and skips dropped folders", () => {
    expect(formatFileSize(340 * 1024)).toBe("340 KB");
    expect(formatFileSize(1.2 * 1024 * 1024)).toBe("1.2 MB");
    const dir = { kind: "file", webkitGetAsEntry: () => ({ isDirectory: true }), getAsFile: () => file("d", "") };
    const ok = { kind: "file", webkitGetAsEntry: () => ({ isDirectory: false }), getAsFile: () => file("a.png", "image/png") };
    const out = filesFromTransfer({ items: [dir, ok] as unknown as DataTransferItemList, files: [] as unknown as FileList });
    expect(out.map((f) => f.name)).toEqual(["a.png"]);
  });

  it("words the import line for each CSV state", () => {
    expect(importLine({ importStatus: "pending" }, undefined)).toBe("Waiting to import");
    expect(importLine({ importStatus: "importing" }, undefined)).toBe("Importing…");
    expect(importLine({ importStatus: null }, undefined)).toBeNull();
    const done = { importStatus: "done" as const };
    const base = { status: "completed", error: null, counts: { inserted: 6, unchanged: 0 } };
    expect(importLine(done, base as never)).toBe("Imported 6 fills");
    expect(importLine(done, { ...base, counts: { inserted: 1, unchanged: 0 } } as never)).toBe("Imported 1 fill");
    expect(importLine(done, { ...base, counts: { inserted: 0, unchanged: 5 } } as never)).toBe("Already imported");
    expect(importLine(done, { ...base, status: "failed", error: "Not a Zerodha tradebook." } as never)).toBe("Not a Zerodha tradebook.");
  });
});

describe("useAttachments", () => {
  it("uploads a picked file with its type and exposes it as ready", async () => {
    await act(async () => hook.add([file("shot.png", "image/png")]));
    await settle();
    expect(generateUploadUrl).toHaveBeenCalledWith({ journalId: "journal-A" });
    expect(fetchMock).toHaveBeenCalledWith("https://upload.example/u", expect.objectContaining({ method: "POST", headers: { "Content-Type": "image/png" } }));
    expect(hook.items[0]).toMatchObject({ name: "shot.png", kind: "image", status: "ready", previewUrl: "blob:preview" });
    expect(hook.ready).toEqual([{ storageId: "storage-1", name: "shot.png", mimeType: "image/png" }]);
    expect(hook.uploading).toBe(false);
  });

  it("sends a Windows-typed CSV as text/csv", async () => {
    await act(async () => hook.add([file("trades.csv", "application/vnd.ms-excel")]));
    await settle();
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ "Content-Type": "text/csv" });
    expect(hook.ready[0].mimeType).toBe("text/csv");
  });

  it("refuses wrong types, empty and oversize files with a plain notice, and adds nothing", async () => {
    await act(async () => hook.add([file("a.svg", "image/svg+xml")]));
    expect(hook.notice).toMatch(/a\.svg can't be attached/);
    await act(async () => hook.add([file("big.pdf", "application/pdf", 5 * 1024 * 1024 + 1)]));
    expect(hook.notice).toBe("big.pdf is larger than 5 MB.");
    await act(async () => hook.add([file("e.png", "image/png", 0)]));
    expect(hook.notice).toBe("e.png is empty.");
    expect(hook.items).toHaveLength(0);
    expect(generateUploadUrl).not.toHaveBeenCalled();
  });

  it("keeps the first four and says so when more are offered", async () => {
    const five = ["1", "2", "3", "4", "5"].map((n) => file(`${n}.png`, "image/png"));
    await act(async () => hook.add(five));
    await settle();
    expect(hook.items).toHaveLength(4);
    expect(hook.remaining).toBe(0);
    expect(hook.notice).toBe("You can attach up to 4 files to one message.");
  });

  it("marks a failed upload, blocks sending until retried, and retry recovers", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({}) });
    await act(async () => hook.add([file("a.pdf", "application/pdf")]));
    await settle();
    expect(hook.items[0]).toMatchObject({ status: "failed", error: "a.pdf didn't upload. Try again." });
    expect(hook.hasFailed).toBe(true);
    expect(hook.ready).toEqual([]);
    await act(async () => hook.retry(hook.items[0].id));
    await settle();
    expect(hook.items[0].status).toBe("ready");
    expect(hook.hasFailed).toBe(false);
  });

  it("holds the send while uploading, and remove/clear free the previews", async () => {
    let finish: (v: unknown) => void = () => {};
    fetchMock.mockReturnValueOnce(new Promise((r) => { finish = r; }));
    await act(async () => hook.add([file("a.png", "image/png"), file("b.png", "image/png")]));
    expect(hook.uploading).toBe(true);
    await act(async () => finish({ ok: true, json: async () => ({ storageId: "s-late" }) }));
    await settle();
    expect(hook.uploading).toBe(false);
    await act(async () => hook.remove(hook.items[0].id));
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(hook.items).toHaveLength(1);
    await act(async () => hook.clear());
    expect(hook.items).toHaveLength(0);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });
});
