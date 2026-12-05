// Chat attachments (backend.md §7.23): images and PDFs go to the model inside the trader's message; a CSV is
// imported as a Zerodha tradebook before the reply (decided with the user 2026-12-03). Uploads go to Convex file
// storage; sendMessage checks each one (type, size, count, unused, recent) before anything is saved.

import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

export const MAX_ATTACHMENTS = 4;
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
/** An upload older than this can't be attached (send it again). */
export const UPLOAD_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_NAME = 200;

export type AttachmentKind = "image" | "pdf" | "csv";
export const vAttachmentKind = v.union(v.literal("image"), v.literal("pdf"), v.literal("csv"));

export const vAttachment = v.object({
  /** From the upload: POST the file to chat.generateUploadUrl's URL, which returns { storageId }. */
  storageId: v.id("_storage"),
  /** The file name shown on the chip and told to the agent. */
  name: v.string(),
  /** The file's MIME type (File.type in the browser). */
  mimeType: v.string(),
});
export type AttachmentInput = typeof vAttachment.type;

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
// Browsers label CSV files differently (Windows often says application/vnd.ms-excel); with a .csv name they all count.
const CSV_TYPES = new Set(["text/csv", "application/csv", "text/comma-separated-values", "application/vnd.ms-excel", "text/plain", ""]);

/** What an attachment is from its MIME type (and, for CSV, its name), or null when it isn't allowed. */
export function attachmentKind(mimeType: string, name: string): AttachmentKind | null {
  const m = mimeType.toLowerCase().split(";")[0].trim();
  if (IMAGE_TYPES.has(m)) return "image";
  if (m === "application/pdf") return "pdf";
  if (m === "text/csv") return "csv";
  if (CSV_TYPES.has(m) && /\.csv$/i.test(name.trim())) return "csv";
  return null;
}

function fail(code: string, message: string): never {
  throw new ConvexError({ code, message });
}

export function cleanName(name: string): string {
  const base = name.split(/[\\/]/).pop()!.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!base) fail("bad_request", "An attachment has no file name.");
  return base.length > MAX_NAME ? base.slice(0, MAX_NAME) : base;
}

export type CheckedAttachment = {
  storageId: Id<"_storage">;
  name: string;
  mimeType: string;
  kind: AttachmentKind;
  size: number;
};

/** Check every attachment before anything is saved. Throws a ConvexError with a plain message on the first problem. */
export async function checkAttachments(ctx: QueryCtx, list: AttachmentInput[], now = Date.now()): Promise<CheckedAttachment[]> {
  if (list.length > MAX_ATTACHMENTS) fail("too_many_attachments", `You can attach up to ${MAX_ATTACHMENTS} files to one message.`);
  const seen = new Set<string>();
  const out: CheckedAttachment[] = [];
  for (const a of list) {
    const name = cleanName(a.name);
    if (seen.has(a.storageId)) fail("bad_request", `${name} is attached twice.`);
    seen.add(a.storageId);
    const kind = attachmentKind(a.mimeType, name);
    if (!kind) fail("attachment_type", `${name} can't be attached. Attach an image (PNG, JPEG, WebP or GIF), a PDF or a CSV tradebook.`);
    const meta = await ctx.db.system.get("_storage", a.storageId);
    if (!meta || now - meta._creationTime > UPLOAD_MAX_AGE_MS) fail("attachment_not_found", `${name} didn't upload. Attach it again.`);
    // The type the upload was stored with must agree with the one given.
    if (meta.contentType && attachmentKind(meta.contentType, name) !== kind)
      fail("attachment_type", `${name} doesn't look like the file type it says it is. Attach it again.`);
    if (meta.size > MAX_ATTACHMENT_BYTES) fail("attachment_too_large", `${name} is larger than 5 MB.`);
    if (meta.size === 0) fail("attachment_not_found", `${name} is empty. Attach it again.`);
    // Each upload can be attached once (so one trader's upload can't be taken into another's journal).
    const used = await ctx.db.query("chatAttachments").withIndex("by_storageId", (q) => q.eq("storageId", a.storageId)).first();
    if (used) fail("attachment_not_found", `${name} was already sent. Attach it again.`);
    out.push({ storageId: a.storageId, name, mimeType: a.mimeType.split(";")[0].trim().toLowerCase(), kind, size: meta.size });
  }
  return out;
}

const KIND_LABEL: Record<AttachmentKind, string> = {
  image: "image, in the message",
  pdf: "PDF, in the message",
  csv: "CSV, imported as a Zerodha tradebook before you reply; the result is the [Import] note",
};

/** The "[Attachments]" system line saved just before the trader's message. */
export function describeAttachments(list: CheckedAttachment[]): string | null {
  if (!list.length) return null;
  return `[Attachments] The trader's next message has: ${list.map((a) => `${a.name} (${KIND_LABEL[a.kind]})`).join("; ")}.`;
}

/** The trader's message content: their text, then images and PDFs as model input. CSVs aren't sent to the model. */
export async function messageContent(ctx: QueryCtx, prompt: string, list: CheckedAttachment[]) {
  const text = prompt || `Attached ${list.map((a) => a.name).join(", ")}`;
  // Images are file parts with an image/* media type (the AI SDK's "image" part is deprecated).
  const parts: ({ type: "text"; text: string } | { type: "file"; data: string; mediaType: string; filename: string })[] = [{ type: "text", text }];
  for (const a of list) {
    if (a.kind === "csv") continue;
    const url = await ctx.storage.getUrl(a.storageId);
    if (!url) fail("attachment_not_found", `${a.name} didn't upload. Attach it again.`);
    parts.push({ type: "file", data: url, mediaType: a.kind === "image" ? a.mimeType : "application/pdf", filename: a.name });
  }
  return parts;
}

export async function saveAttachmentRows(
  ctx: MutationCtx,
  journalId: Id<"journals">,
  threadId: string,
  messageId: string,
  list: CheckedAttachment[],
) {
  for (const a of list)
    await ctx.db.insert("chatAttachments", {
      journalId,
      threadId,
      messageId,
      storageId: a.storageId,
      kind: a.kind,
      name: a.name,
      mimeType: a.mimeType,
      size: a.size,
      ...(a.kind === "csv" ? { importStatus: "pending" as const } : {}),
    });
}

export async function attachmentView(ctx: QueryCtx, d: Doc<"chatAttachments">) {
  return {
    id: d._id,
    messageId: d.messageId,
    kind: d.kind,
    name: d.name,
    mimeType: d.mimeType,
    size: d.size,
    url: await ctx.storage.getUrl(d.storageId),
    /** CSV only: "pending"/"importing" until the import ran, then "done" with importId (api.imports.getImport). */
    importStatus: d.importStatus ?? null,
    importId: d.importId ?? null,
  };
}
export type AttachmentView = Awaited<ReturnType<typeof attachmentView>>;

/** Purge helper: delete up to `limit` of a journal's attachments and their files. Returns how many. */
export async function purgeAttachments(ctx: MutationCtx, journalId: Id<"journals">, limit: number) {
  const rows = await ctx.db.query("chatAttachments").withIndex("by_journalId", (q) => q.eq("journalId", journalId)).take(limit);
  for (const r of rows) {
    await ctx.storage.delete(r.storageId).catch(() => undefined);
    await ctx.db.delete("chatAttachments", r._id);
  }
  return rows.length;
}
