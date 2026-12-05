// Tradebook import pieces shared by the in-chat picker (import.html) and the one-time upload page (upload.html):
// the 4 MB check, the file picker / drop zone and the import report. No host or network code here.
import { useId, useState, type DragEvent } from "react";

export const MAX_BYTES = 4_000_000;
export const TOO_LARGE = "This file is over 4 MB. Export a shorter date range from Zerodha Console and import it in parts.";
export const TRADEBOOK_HINT = "Download it from Zerodha Console → Reports → Tradebook.";

export interface ImportView {
  id: string;
  status: "completed" | "failed" | "processing";
  fileName: string | null;
  error: string | null;
  completedAt: number | null;
  counts: {
    rows: number;
    inserted: number;
    updated: number;
    unchanged: number;
    duplicateRowsInFile: number;
    invalidRows: number;
    mergedEntries: number;
    questions: number;
  };
  rowErrors: { rowNumber: number; message: string }[];
}

/** A message to show instead of sending the file, or null when it can go. Checked before any upload. */
export function checkFile(file: File): string | null {
  if (file.size > MAX_BYTES) return TOO_LARGE;
  if (file.size === 0) return "The file is empty.";
  return null;
}

const nf = new Intl.NumberFormat("en-IN");

export function FilePicker({ disabled, onFile, label = "Choose tradebook CSV" }: { disabled?: boolean; onFile: (file: File) => void; label?: string }) {
  const inputId = useId();
  const [over, setOver] = useState(false);

  const take = (files: FileList | null) => {
    const file = files?.[0];
    if (file && !disabled) onFile(file);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    take(e.dataTransfer.files);
  };

  return (
    <div
      className="vi-drop"
      data-over={over ? "" : undefined}
      data-disabled={disabled ? "" : undefined}
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
        <path d="M14 3v5h5M12 18v-6M9 15l3-3 3 3" />
      </svg>
      <div className="vi-drop-text">
        <label htmlFor={inputId} className="vi-button" data-disabled={disabled ? "" : undefined}>
          {label}
        </label>
        <span className="vi-muted">or drop it here · CSV, up to 4 MB</span>
      </div>
      <input
        id={inputId}
        className="vi-file"
        type="file"
        accept=".csv,text/csv"
        disabled={disabled}
        onChange={(e) => {
          take(e.currentTarget.files);
          e.currentTarget.value = ""; // the same file can be chosen again after a fix
        }}
      />
    </div>
  );
}

/** What an import did: added, already present, repeated rows and rows that need attention, with reasons. */
export function ImportReport({ imp }: { imp: ImportView }) {
  const file = imp.fileName || "your tradebook";
  if (imp.status === "failed") {
    return (
      <div className="vi-alert" data-tone="bad" role="alert">
        <strong>Nothing was imported from {file}.</strong>
        <p>{imp.error ?? "The file couldn't be read."}</p>
        <p>Choose another file: it must be the tradebook CSV from Zerodha Console.</p>
      </div>
    );
  }
  if (imp.status === "processing") {
    return (
      <p className="vi-muted" role="status">
        {file} is still being imported. Check again in a moment.
      </p>
    );
  }

  const c = imp.counts;
  const stats: { label: string; value: number; tone?: string }[] = [
    { label: "Added", value: c.inserted, tone: c.inserted > 0 ? "good" : undefined },
    { label: "Already in your journal", value: c.unchanged + c.updated },
  ];
  if (c.duplicateRowsInFile > 0) stats.push({ label: "Repeated rows in the file", value: c.duplicateRowsInFile });
  stats.push({ label: "Rows that need attention", value: c.invalidRows, tone: c.invalidRows > 0 ? "warning" : undefined });
  if (c.mergedEntries > 0) stats.push({ label: "Matched to entries you logged", value: c.mergedEntries });
  if (c.questions > 0) stats.push({ label: "Matches to confirm in Vayu", value: c.questions, tone: "warning" });
  const more = c.invalidRows - imp.rowErrors.length;

  return (
    <div className="vi-report" role="status">
      <p className="vi-report-head">
        Imported <strong>{file}</strong>
      </p>
      <dl className="vi-stats">
        {stats.map((s) => (
          <div key={s.label} className="vi-stat" data-tone={s.tone}>
            <dt>{s.label}</dt>
            <dd>{nf.format(s.value)}</dd>
          </div>
        ))}
      </dl>
      {c.updated > 0 && (
        <p className="vi-muted vi-small">
          {nf.format(c.updated)} already-imported {c.updated === 1 ? "fill was" : "fills were"} refreshed with Zerodha&apos;s values;
          your own corrections and notes are kept.
        </p>
      )}
      {c.invalidRows > 0 && (
        <div className="vi-alert" data-tone="warning">
          <ul className="vi-rows">
            {imp.rowErrors.map((r) => (
              <li key={`${r.rowNumber}:${r.message}`}>
                <strong>Row {r.rowNumber}:</strong> {r.message}
              </li>
            ))}
            {more > 0 && <li>…and {nf.format(more)} more.</li>}
          </ul>
          <p>Fix it in the CSV or export again; fills already imported won&apos;t be added twice.</p>
        </div>
      )}
    </div>
  );
}
