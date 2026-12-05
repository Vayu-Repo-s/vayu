"use client";

import { useRef, useState } from "react";
import { useAction, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useJournalId } from "@/components/JournalContext";
import { plainError } from "./useSessions";
import { toolRow } from "@/convex/lib/toolRows";
import { captureWebError } from "@/lib/browserAnalytics";

export type WorkbookView = FunctionReturnType<typeof api.workbooks.get>;

export function workbookPath(journalId: Id<"journals">, workbookId: Id<"workbooks">) {
  return `/?${new URLSearchParams({ journal: journalId, workbook: workbookId })}`;
}

/** Uses the same evidence as the hidden create_workbook activity row. */
export function workbookIdOf(part: { state?: string; output?: unknown }): Id<"workbooks"> | null {
  if (part.state !== "output-available") return null;
  const row = toolRow({ type: "tool-create_workbook", toolName: "create_workbook", ...part });
  const id = row.evidence.workbookId;
  return row.hidden && typeof id === "string" && id ? id as Id<"workbooks"> : null;
}

export function useWorkbook(workbookId: Id<"workbooks">) {
  const journalId = useJournalId();
  const workbook = useQuery(api.workbooks.get, { journalId, workbookId });
  const downloadAction = useAction(api.workbookXlsx.downloadXlsx);
  const running = useRef(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  async function download() {
    if (running.current) return;
    running.current = true;
    setDownloading(true);
    setDownloadError(null);
    try {
      // Generate on every click so expired links and old report data are never reused.
      const { url, filename } = await downloadAction({ journalId, workbookId });
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error("Excel file could not be downloaded.");
      }
      // Cross-origin storage URLs ignore <a download>. A local blob keeps the
      // backend's descriptive filename and avoids navigating away from Vayu.
      const objectUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = filename;
      try {
        document.body.append(link);
        link.click();
      } finally {
        link.remove();
        // Leave enough time for the browser to start reading the download.
        setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
      }
    } catch (err) {
      captureWebError(err, "export");
      setDownloadError(plainError(err));
    } finally {
      running.current = false;
      setDownloading(false);
    }
  }

  return { workbook, downloading, downloadError, download };
}
