"use client";

import { Component, type ReactNode } from "react";
import { useUndo } from "@/components/harness/useUndo";

/** The exact save's Undo action, kept separate from the evidence disclosure. */
export function UndoAction({ undoId }: { undoId: string }) {
  return (
    <UndoBoundary key={undoId}>
      <UndoControl undoId={undoId} />
    </UndoBoundary>
  );
}

class UndoBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? (
      <span role="status" className="text-xs text-muted-foreground">
        <span aria-hidden="true">· </span>Undo unavailable
      </span>
    ) : this.props.children;
  }
}

function UndoControl({ undoId }: { undoId: string }) {
  const { status, loading, pending, error, undo } = useUndo(undoId);

  return (
    <span className="inline-flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
      <span aria-hidden="true">·</span>
      {loading ? (
        <span role="status">Checking Undo…</span>
      ) : !status ? (
        <span>Undo unavailable</span>
      ) : status.state === "available" || pending ? (
        <button
          type="button"
          data-slot="button"
          aria-label={`Undo ${status.summary}`}
          aria-disabled={pending || undefined}
          aria-busy={pending || undefined}
          onClick={() => {
            if (!pending) void undo();
          }}
          className="rounded-sm py-0.5 text-xs text-muted-foreground underline decoration-border underline-offset-2 transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-disabled:cursor-wait aria-disabled:opacity-60"
        >
          {pending ? "Undoing…" : "Undo"}
        </button>
      ) : status.state === "undone" ? (
        <span role="status">
          Undone<span className="sr-only">: {status.summary}</span>
        </span>
      ) : (
        <span className="wrap-anywhere">
          {status.reason || (status.state === "expired"
            ? "Undo has expired."
            : "This save has changed and can no longer be undone.")}
        </span>
      )}
      {error && status?.state === "available" && (
        <span role="alert" className="text-loss wrap-anywhere">
          {error}
        </span>
      )}
    </span>
  );
}
