// Quiet tool rows for one assistant message (design.md §0.2, backend.md §7.14).
// Wording comes from the backend's pure `toolRow`; this decides which rows
// the harness draws and the status line above them.

import { toolRow, type ToolRow } from "@/convex/lib/toolRows";

export type { ToolRow };

/** A `tool-*` (or `dynamic-tool`) part of an assistant UI message. */
export interface ToolPart {
  type: string;
  toolCallId?: string;
  toolName?: string;
  state?: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
}

export interface KeyedToolRow {
  key: string;
  row: ToolRow;
}

/** Drawn as dashboard cards in the conversation, so they get no row. */
const SHOWN_AS_CARDS = new Set([
  "create_dashboard",
  "edit_dashboard",
  "reset_dashboard",
]);

function nameOf(part: ToolPart): string {
  return part.type === "dynamic-tool"
    ? (part.toolName ?? "")
    : part.type.replace(/^tool-/, "");
}

export function isToolPart(part: { type?: unknown }): boolean {
  return (
    typeof part.type === "string" &&
    (part.type.startsWith("tool-") || part.type === "dynamic-tool")
  );
}

/**
 * The rows to draw, in call order: hidden rows (a proposal card or the
 * dashboard shows them) and dashboard cards are left out; failures stay.
 */
export function rowsFor(parts: ToolPart[], messageKey: string): KeyedToolRow[] {
  const rows: KeyedToolRow[] = [];
  parts.forEach((part, index) => {
    if (SHOWN_AS_CARDS.has(nameOf(part))) return;
    const row = toolRow({ ...part, toolName: part.toolName ?? nameOf(part) });
    if (row.hidden) return;
    rows.push({ key: part.toolCallId ?? `${messageKey}-${index}`, row });
  });
  return rows;
}

/**
 * The line shown while a reply is in progress: the running row's label, else
 * "Replying…" once text streams, else "Thinking…". `null` when finished.
 * A failed reply reads "Vayu couldn't finish this reply".
 */
export function activityLine(
  status: string,
  hasBody: boolean,
  rows: KeyedToolRow[],
): { text: string; tone: "working" | "failed" } | null {
  if (status === "failed")
    return { text: "Vayu couldn’t finish this reply", tone: "failed" };
  if (status !== "streaming" && status !== "pending") return null;
  if (rows.some((r) => r.row.status === "running")) return null; // the row itself shows it
  return { text: hasBody ? "Replying…" : "Thinking…", tone: "working" };
}

/** Whether a row can expand: it has trades, notes or days behind it. */
export function hasEvidence(row: ToolRow): boolean {
  const e = row.evidence;
  return e.executionIds.length + e.noteIds.length + e.dates.length > 0;
}
