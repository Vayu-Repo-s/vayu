"use client";

import type { ImportRow } from "@/components/harness/composerInput";
import { QuietStatusRow } from "@/components/harness/ToolActivity";

/** Quiet system row for `/import` tradebook results in a session. */
export function ImportNoteRow({ row }: { row: ImportRow }) {
  return (
    <div className="py-0.5">
      <QuietStatusRow
        status={row.status}
        label={row.label}
        error={row.error}
      />
    </div>
  );
}
