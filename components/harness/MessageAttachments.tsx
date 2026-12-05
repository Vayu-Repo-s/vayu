"use client";

import { useState } from "react";
import {
  AlertCircle,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  ImageOff,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  formatFileSize,
  importLine,
  useAttachmentImport,
  type AttachmentImport,
  type AttachmentView,
} from "@/components/harness/useAttachments";
import { cn } from "@/lib/utils";

/**
 * Matches the backend's auto-generated prompt (`Attached <names>`) when a
 * message was sent without typed text, so we can hide the redundant text
 * bubble once the message's attachment cards are rendered.
 */
export function isAutoAttachmentText(
  bodyText: string,
  attachments: readonly Pick<AttachmentView, "name">[],
): boolean {
  if (attachments.length === 0) return false;
  const expected = `Attached ${attachments.map((a) => a.name).join(", ")}`;
  return bodyText.trim() === expected;
}

export type CsvImportTone = "pending" | "running" | "gain" | "loss" | "muted";

/** Status line and semantic tone for a sent CSV tradebook attachment card. */
export function csvImportState(
  attachment: Pick<AttachmentView, "importStatus">,
  result: AttachmentImport | null | undefined,
): { label: string; tone: CsvImportTone } | null {
  const label = importLine(attachment, result);
  if (!label) return null;
  if (attachment.importStatus === "pending") return { label, tone: "pending" };
  if (attachment.importStatus === "importing") return { label, tone: "running" };
  if (result?.status === "failed") return { label, tone: "loss" };
  if (result?.status === "completed" && result.counts.inserted > 0) {
    return { label, tone: "gain" };
  }
  return { label, tone: "muted" };
}

/**
 * Sent message attachment cards for the user message branch in `ChatPanel`.
 * Renders image thumbnails (opening a modal lightbox), PDF links, and live
 * CSV tradebook import status cards.
 */
export function MessageAttachments({
  attachments,
}: {
  attachments: readonly AttachmentView[];
}) {
  const [preview, setPreview] = useState<AttachmentView | null>(null);
  if (attachments.length === 0) return null;

  const images = attachments.filter((a) => a.kind === "image");
  const files = attachments.filter((a) => a.kind !== "image");

  return (
    <>
      <div className="flex max-w-full flex-col items-end gap-1.5">
        {images.length > 0 && (
          <div
            className="flex max-w-full flex-wrap justify-end gap-1.5"
            aria-label="Attached images"
          >
            {images.map((img) =>
              img.url ? (
                <button
                  key={img.id}
                  type="button"
                  data-slot="button"
                  onClick={() => setPreview(img)}
                  aria-label={`Preview ${img.name}`}
                  title={`${img.name} (${formatFileSize(img.size)})`}
                  className="group relative overflow-hidden rounded-lg border border-border bg-card-elevated transition-colors duration-[120ms] hover:border-foreground/25 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  {/* Local/signed Convex storage URLs cannot be statically optimized by next/image. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={img.url}
                    alt={img.name}
                    loading="lazy"
                    className="block size-28 object-cover transition-opacity duration-[120ms] group-hover:opacity-95 sm:size-32"
                  />
                </button>
              ) : (
                <div
                  key={img.id}
                  className="flex w-full max-w-full items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2 sm:w-auto sm:min-w-[220px] sm:max-w-[300px]"
                >
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border-subtle bg-muted">
                    <ImageOff
                      className="size-4 text-muted-foreground"
                      aria-hidden="true"
                    />
                  </div>
                  <div className="min-w-0 flex-1 text-left">
                    <div
                      className="truncate text-[13px] font-medium leading-snug text-foreground"
                      title={img.name}
                    >
                      {img.name}
                    </div>
                    <div className="text-xs leading-snug text-muted-foreground tabular-nums">
                      File unavailable · {formatFileSize(img.size)}
                    </div>
                  </div>
                </div>
              ),
            )}
          </div>
        )}

        {files.length > 0 && (
          <div
            className="flex w-full max-w-full flex-col items-end gap-1.5"
            aria-label="Attached files"
          >
            {files.map((file) =>
              file.kind === "csv" ? (
                <CsvAttachmentCard key={file.id} attachment={file} />
              ) : (
                <PdfAttachmentCard key={file.id} attachment={file} />
              ),
            )}
          </div>
        )}
      </div>

      <Dialog
        open={Boolean(preview)}
        onOpenChange={(open) => {
          if (!open) setPreview(null);
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="tw max-w-[calc(100vw-2rem)] gap-3 overflow-hidden p-4 sm:max-w-3xl"
        >
          {preview && (
            <>
              <div className="flex min-w-0 items-start justify-between gap-3">
                <DialogHeader className="min-w-0 flex-1 text-left">
                  <DialogTitle className="truncate">{preview.name}</DialogTitle>
                  <DialogDescription className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                    <span>{formatFileSize(preview.size)}</span>
                    {preview.url && (
                      <>
                        <span aria-hidden="true">·</span>
                        <a
                          href={preview.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded text-link hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        >
                          <span>Open original</span>
                          <ExternalLink className="size-3" aria-hidden="true" />
                        </a>
                      </>
                    )}
                  </DialogDescription>
                </DialogHeader>
                <DialogClose asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Close preview"
                    className="shrink-0 text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-4" aria-hidden="true" />
                  </Button>
                </DialogClose>
              </div>
              {preview.url && (
                <div className="flex min-w-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/40">
                  {/* Signed Convex storage URL cannot be statically optimized by next/image. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={preview.url}
                    alt={preview.name}
                    className="max-h-[72vh] w-auto max-w-full object-contain"
                  />
                </div>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function PdfAttachmentCard({ attachment }: { attachment: AttachmentView }) {
  return (
    <AttachmentFileCard
      attachment={attachment}
      icon={<FileText className="size-4 text-muted-foreground" aria-hidden="true" />}
      actionLabel={`Open ${attachment.name}`}
      actionIcon={<ExternalLink className="size-3.5" aria-hidden="true" />}
      downloadFile={false}
      subtitle={
        attachment.url
          ? `${formatFileSize(attachment.size)} · PDF`
          : `File unavailable · ${formatFileSize(attachment.size)}`
      }
    />
  );
}

function CsvAttachmentCard({ attachment }: { attachment: AttachmentView }) {
  const result = useAttachmentImport(attachment);
  const status = csvImportState(attachment, result);

  return (
    <AttachmentFileCard
      attachment={attachment}
      icon={
        <FileSpreadsheet
          className="size-4 text-muted-foreground"
          aria-hidden="true"
        />
      }
      actionLabel={`Download ${attachment.name}`}
      actionIcon={<Download className="size-3.5" aria-hidden="true" />}
      downloadFile
      subtitle={
        attachment.url
          ? `${formatFileSize(attachment.size)} · CSV`
          : `File unavailable · ${formatFileSize(attachment.size)}`
      }
      status={status}
    />
  );
}

function AttachmentFileCard({
  attachment,
  icon,
  actionLabel,
  actionIcon,
  downloadFile,
  subtitle,
  status,
}: {
  attachment: AttachmentView;
  icon: React.ReactNode;
  actionLabel: string;
  actionIcon: React.ReactNode;
  downloadFile: boolean;
  subtitle: string;
  status?: { label: string; tone: CsvImportTone } | null;
}) {
  return (
    <div
      className={cn(
        "flex w-full max-w-full items-center gap-2.5 rounded-lg border bg-card-elevated px-3 py-2 text-left sm:w-auto sm:min-w-[232px] sm:max-w-[320px]",
        attachment.url ? "border-border" : "border-border bg-card",
      )}
    >
      <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border-subtle bg-muted">
        {icon}
      </div>

      <div className="min-w-0 flex-1">
        <div
          className="truncate text-[13px] font-medium leading-snug text-foreground"
          title={attachment.name}
        >
          {attachment.name}
        </div>
        {status && (
          <div
            className={cn(
              "mt-0.5 flex items-center gap-1.5 text-xs leading-snug wrap-anywhere",
              status.tone === "loss"
                ? "text-loss"
                : status.tone === "gain"
                  ? "text-gain"
                  : "text-muted-foreground",
            )}
          >
            {status.tone === "loss" ? (
              <AlertCircle
                className="size-3 shrink-0 text-loss"
                aria-hidden="true"
              />
            ) : (
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  status.tone === "running"
                    ? "bg-primary animate-pulse motion-reduce:animate-none"
                    : status.tone === "gain"
                      ? "bg-gain-mark"
                      : "bg-muted-foreground/60",
                )}
              />
            )}
            <span className="min-w-0">{status.label}</span>
          </div>
        )}
        <div className="text-xs leading-snug text-muted-foreground tabular-nums">
          {subtitle}
        </div>
      </div>

      {attachment.url && (
        <a
          href={attachment.url}
          target="_blank"
          rel="noopener noreferrer"
          download={downloadFile ? attachment.name : undefined}
          aria-label={actionLabel}
          title={actionLabel}
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none max-md:-mr-1 max-md:size-11"
        >
          {actionIcon}
        </a>
      )}
    </div>
  );
}
