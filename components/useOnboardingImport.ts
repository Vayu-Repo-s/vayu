"use client";

import { useRef, useState } from "react";
import { useAction, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import type { Id } from "@/convex/_generated/dataModel";
import { api } from "@/convex/_generated/api";
import { captureWebError } from "@/lib/browserAnalytics";
import { formatConvexError } from "@/lib/vayu";

export type OnboardingImportResult = FunctionReturnType<
  typeof api.imports.importZerodhaFile
>;

export interface OnboardingImportController {
  phase: "idle" | "uploading" | "importing";
  result: OnboardingImportResult | null;
  error: string | null;
  fileName: string | null;
  importFile: (file: File) => Promise<void>;
}

/** An immediate journal import, independent of saving the onboarding answers. */
export function useOnboardingImport(
  journalId: Id<"journals">,
): OnboardingImportController {
  const generateUploadUrl = useMutation(api.imports.generateUploadUrl);
  const importZerodhaFile = useAction(api.imports.importZerodhaFile);
  const running = useRef(false);
  const [phase, setPhase] = useState<OnboardingImportController["phase"]>("idle");
  const [result, setResult] = useState<OnboardingImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);

  async function importFile(file: File) {
    if (running.current) return;
    setError(null);
    if (!/\.csv$/i.test(file.name) || file.size === 0) {
      setError("Choose a Zerodha tradebook CSV with trades in it.");
      return;
    }
    running.current = true;
    setFileName(file.name);
    setResult(null);
    setPhase("uploading");
    try {
      const url = await generateUploadUrl({});
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": file.type || "text/csv" },
        body: file,
      });
      if (!response.ok) throw new Error("The file didn't upload. Please try again.");
      const uploaded: unknown = await response.json();
      if (
        !uploaded || typeof uploaded !== "object" ||
        !("storageId" in uploaded) || typeof uploaded.storageId !== "string" ||
        !uploaded.storageId
      ) throw new Error("The file didn't upload. Please try again.");
      setPhase("importing");
      setResult(await importZerodhaFile({
        journalId,
        storageId: uploaded.storageId as Id<"_storage">,
        fileName: file.name,
      }));
    } catch (err) {
      captureWebError(err, "import");
      setError(formatConvexError(err));
    } finally {
      running.current = false;
      setPhase("idle");
    }
  }

  return { phase, result, error, fileName, importFile };
}
