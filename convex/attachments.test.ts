/// <reference types="vite/client" />
import { mockModel } from "@convex-dev/agent";
import agentTest from "@convex-dev/agent/test";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setLanguageModelForTesting } from "./journalAgent";
import { attachmentKind, describeAttachments } from "./lib/attachments";
import equityCsv from "./fixtures/zerodha_equity.csv?raw";
import notTradebook from "./fixtures/not_a_tradebook.csv?raw";
import schema from "./schema";
import { withAiAccess } from "../test/access";
import { inJournal } from "../test/journalClient";

const modules = import.meta.glob("./**/*.ts");
const page = { numItems: 50, cursor: null };
const list = { kind: "list" as const, startOrder: 0 };

async function setup() {
  const t = convexTest(schema, modules);
  agentTest.register(t);
  const asA = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_a", tokenIdentifier: "https://clerk.test|user_a" }));
  const asB = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_b", tokenIdentifier: "https://clerk.test|user_b" }));
  await withAiAccess(t);
  return { t, asA, asB };
}

type Part = { type: string; text?: string; data?: unknown; mediaType?: string; filename?: string };
type PromptMessage = { role: string; content: Part[] | string };
/** A model that answers with one text and accepts any URL (so the AI SDK doesn't try to download files). */
function model(text = "Got it.") {
  const m = mockModel({ contentSteps: [[{ type: "text", text }]], supportedUrls: { "*": [/.*/] } });
  setLanguageModelForTesting(m);
  return m as typeof m & { doStreamCalls: { prompt: PromptMessage[] }[] };
}

async function upload(t: Awaited<ReturnType<typeof setup>>["t"], body: string | Uint8Array, type: string): Promise<Id<"_storage">> {
  return await t.run(async (ctx) => ctx.storage.store(new Blob([body as BlobPart], { type })));
}

async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
    return undefined;
  } catch (e) {
    return e instanceof ConvexError ? (e.data as { code: string }).code : String(e);
  }
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
const PDF = "%PDF-1.4 fake";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-25T06:00:00Z"));
});
afterEach(() => {
  setLanguageModelForTesting(null);
  vi.useRealTimers();
});

describe("attachment rules", () => {
  test("kinds by MIME type, CSV also by name", () => {
    expect(attachmentKind("image/png", "a.png")).toBe("image");
    expect(attachmentKind("image/jpeg", "a.jpg")).toBe("image");
    expect(attachmentKind("application/pdf", "a.pdf")).toBe("pdf");
    expect(attachmentKind("text/csv", "trades")).toBe("csv");
    expect(attachmentKind("application/vnd.ms-excel", "tradebook.csv")).toBe("csv");
    expect(attachmentKind("application/vnd.ms-excel", "book.xls")).toBeNull();
    expect(attachmentKind("image/svg+xml", "a.svg")).toBeNull();
    expect(attachmentKind("text/html", "a.html")).toBeNull();
  });
});

describe("chat attachments", () => {
  test("images and PDFs reach the model in the trader's message; listMessages returns them with URLs", async () => {
    const { t, asA } = await setup();
    const m = model("That's a breakout chart.");
    const img = await upload(t, PNG, "image/png");
    const pdf = await upload(t, PDF, "application/pdf");
    const r = await asA.mutation(api.chat.sendMessage, {
      prompt: "What do you see?",
      attachments: [
        { storageId: img, name: "C:\\shots\\chart.png", mimeType: "image/png" },
        { storageId: pdf, name: "contract-note.pdf", mimeType: "application/pdf" },
      ],
    });
    await t.finishAllScheduledFunctions(() => {});

    const prompt = m.doStreamCalls.at(-1)!.prompt;
    const user = prompt.filter((p) => p.role === "user").at(-1)!;
    const parts = user.content as Part[];
    expect(parts[0]).toMatchObject({ type: "text", text: "What do you see?" });
    expect(parts.filter((p) => p.type === "file").map((p) => [p.mediaType, p.filename])).toEqual([
      ["image/png", "chart.png"],
      ["application/pdf", "contract-note.pdf"],
    ]);
    const system = prompt.filter((p) => p.role === "system").map((p) => (typeof p.content === "string" ? p.content : "")).join("\n");
    expect(system).toContain("[Attachments] The trader's next message has: chart.png (image, in the message); contract-note.pdf (PDF, in the message).");

    const msgs = await asA.query(api.chat.listMessages, { threadId: r.threadId, paginationOpts: page, streamArgs: list });
    expect(msgs.attachments.map((a) => ({ messageId: a.messageId, kind: a.kind, name: a.name, size: a.size, hasUrl: !!a.url }))).toEqual([
      { messageId: r.messageId, kind: "image", name: "chart.png", size: PNG.length, hasUrl: true },
      { messageId: r.messageId, kind: "pdf", name: "contract-note.pdf", size: PDF.length, hasUrl: true },
    ]);
    expect(msgs.page.some((p) => p.id === r.messageId)).toBe(true);
  });

  test("a Zerodha CSV is imported before the reply, which sees the [Import] note", async () => {
    const { t, asA } = await setup();
    const m = model("Imported.");
    const csv = await upload(t, equityCsv, "text/csv");
    const r = await asA.mutation(api.chat.sendMessage, { prompt: "", attachments: [{ storageId: csv, name: "tradebook.csv", mimeType: "text/csv" }] });
    await t.finishAllScheduledFunctions(() => {});

    const prompt = m.doStreamCalls.at(-1)!.prompt;
    const text = JSON.stringify(prompt);
    expect(text).toContain("Attached tradebook.csv");
    expect(text).toContain("[Import] The trader imported a tradebook tradebook.csv: 6 fills");
    // The CSV itself isn't sent to the model.
    expect(prompt.flatMap((p) => (typeof p.content === "string" ? [] : p.content)).some((p) => p.type === "file")).toBe(false);
    expect((await asA.query(api.journal.getDay, { date: "2026-11-23" })).executions).toHaveLength(4);

    const msgs = await asA.query(api.chat.listMessages, { threadId: r.threadId, paginationOpts: page, streamArgs: list });
    expect(msgs.attachments).toHaveLength(1);
    expect(msgs.attachments[0]).toMatchObject({ kind: "csv", importStatus: "done" });
    const imp = await asA.query(api.imports.getImport, { importId: msgs.attachments[0].importId! });
    expect(imp).toMatchObject({ status: "completed", fileName: "tradebook.csv" });
  });

  test("a CSV that isn't a Zerodha tradebook is a failed import the reply knows about", async () => {
    const { t, asA } = await setup();
    const m = model("That isn't a tradebook.");
    const csv = await upload(t, notTradebook, "text/csv");
    await asA.mutation(api.chat.sendMessage, { prompt: "import this", attachments: [{ storageId: csv, name: "bank.csv", mimeType: "text/csv" }] });
    await t.finishAllScheduledFunctions(() => {});
    expect(JSON.stringify(m.doStreamCalls.at(-1)!.prompt)).toContain("[Import] The tradebook bank.csv could not be imported");
    expect((await asA.query(api.imports.listImports, {}))[0]).toMatchObject({ status: "failed", fileName: "bank.csv" });
  });

  test("each problem has its own code, and nothing is saved", async () => {
    const { t, asA } = await setup();
    model();
    const img = () => upload(t, PNG, "image/png");
    const send = async (attachments: { storageId: Id<"_storage">; name: string; mimeType: string }[], prompt = "look") =>
      await codeOf(asA.mutation(api.chat.sendMessage, { prompt, attachments }));

    const five = await Promise.all([1, 2, 3, 4, 5].map(() => img()));
    expect(await send(five.map((s, i) => ({ storageId: s, name: `${i}.png`, mimeType: "image/png" })))).toBe("too_many_attachments");
    expect(await send([{ storageId: await upload(t, "<html>", "text/html"), name: "a.html", mimeType: "text/html" }])).toBe("attachment_type");
    // Says PNG, stored as a PDF.
    expect(await send([{ storageId: await upload(t, PDF, "application/pdf"), name: "a.png", mimeType: "image/png" }])).toBe("attachment_type");
    expect(await send([{ storageId: await upload(t, new Uint8Array(5 * 1024 * 1024 + 1), "image/png"), name: "big.png", mimeType: "image/png" }])).toBe(
      "attachment_too_large",
    );
    const gone = await img();
    await t.run(async (ctx) => ctx.storage.delete(gone));
    expect(await send([{ storageId: gone, name: "gone.png", mimeType: "image/png" }])).toBe("attachment_not_found");
    const old = await img();
    vi.setSystemTime(new Date("2026-11-26T07:00:00Z"));
    expect(await send([{ storageId: old, name: "old.png", mimeType: "image/png" }])).toBe("attachment_not_found");
    const twice = await img();
    expect(await send([{ storageId: twice, name: "a.png", mimeType: "image/png" }, { storageId: twice, name: "a.png", mimeType: "image/png" }])).toBe("bad_request");
    expect(await send([], "  ")).toBe("bad_request");

    // None of the refused sends saved a message or an attachment.
    expect(await t.run(async (ctx) => (await ctx.db.query("chatAttachments").collect()).length)).toBe(0);
    expect(await t.run(async (ctx) => (await ctx.db.query("chatThreads").collect()).length)).toBe(0);

    // An upload can be sent once.
    const once = await img();
    expect(await send([{ storageId: once, name: "a.png", mimeType: "image/png" }])).toBeUndefined();
    expect(await send([{ storageId: once, name: "a.png", mimeType: "image/png" }])).toBe("attachment_not_found");
  });

  test("another trader is refused: their journal, an upload already sent, the messages and the upload URL", async () => {
    const { t, asA, asB } = await setup();
    model();
    const aJournal = (await asA.mutation(api.journals.ensureDefault, {})).journalId;
    const img = await upload(t, PNG, "image/png");
    expect(
      await codeOf(asB.mutation(api.chat.sendMessage, { journalId: aJournal, prompt: "x", attachments: [{ storageId: img, name: "a.png", mimeType: "image/png" }] })),
    ).toBe("not_found");
    const r = await asA.mutation(api.chat.sendMessage, { prompt: "mine", attachments: [{ storageId: img, name: "a.png", mimeType: "image/png" }] });
    await t.finishAllScheduledFunctions(() => {});
    // B can't take A's sent upload into their own journal.
    expect(await codeOf(asB.mutation(api.chat.sendMessage, { prompt: "x", attachments: [{ storageId: img, name: "a.png", mimeType: "image/png" }] }))).toBe(
      "attachment_not_found",
    );
    expect(await codeOf(asB.query(api.chat.listMessages, { journalId: aJournal, threadId: r.threadId, paginationOpts: page, streamArgs: list }))).toBe("not_found");
    expect(await codeOf(asB.mutation(api.chat.generateUploadUrl, { journalId: aJournal }))).toBe("not_found");
    expect(typeof (await asA.mutation(api.chat.generateUploadUrl, {}))).toBe("string");
  });

  test("dev smoke helpers send an attachment without a Clerk session", async () => {
    const { t } = await setup();
    const m = model();
    const storageId = await t.action(internal.chat.devUploadAttachment, { mimeType: "image/png", base64: btoa("\x89PNG1234") });
    // devSendMessage needs the smoke trader on a trial too.
    const r = await t.mutation(internal.chat.devSendMessage, { owner: "att", prompt: "see", attachments: [{ storageId, name: "s.png", mimeType: "image/png" }] });
    await t.finishAllScheduledFunctions(() => {});
    expect(r.queued).toBe(false);
    expect(JSON.stringify(m.doStreamCalls.at(-1)!.prompt)).toContain("s.png (image, in the message)");
  });

  test("deleting a journal deletes its attachments and their files", async () => {
    const { t, asA } = await setup();
    model();
    await asA.mutation(api.journals.ensureDefault, {});
    const gone = (await asA.mutation(api.journals.create, { name: "Scratch" })).journalId;
    const img = await upload(t, PNG, "image/png");
    // The row is inserted directly: a chat thread in the purge trips a convex-test scheduler artifact
    // ("A mutation cannot cancel itself"); the send path is covered above.
    await t.run(async (ctx) => {
      await ctx.db.insert("chatAttachments", { journalId: gone, threadId: "t", messageId: "m", storageId: img, kind: "image", name: "a.png", mimeType: "image/png", size: 8 });
    });
    await asA.mutation(api.journals.remove, { journalId: gone, confirmName: "Scratch" });
    await t.finishAllScheduledFunctions(() => {});
    expect(await t.run(async (ctx) => (await ctx.db.query("chatAttachments").collect()).length)).toBe(0);
    expect(await t.run(async (ctx) => ctx.db.system.get("_storage", img))).toBeNull();
  });

  test("the [Attachments] line", () => {
    expect(describeAttachments([])).toBeNull();
    expect(describeAttachments([{ storageId: "s" as Id<"_storage">, name: "t.csv", mimeType: "text/csv", kind: "csv", size: 1 }])).toBe(
      "[Attachments] The trader's next message has: t.csv (CSV, imported as a Zerodha tradebook before you reply; the result is the [Import] note).",
    );
  });
});
