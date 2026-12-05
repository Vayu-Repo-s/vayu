"use client";

import { Expand, X } from "lucide-react";
import { createContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";

export const ExpandedCardContext = createContext(false);

export function EmptyDashboardCard({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <section className="openui-dashboard-card" aria-label={title}>
      <header className="openui-dashboard-card-head">
        <div>
          <h3 className="openui-dashboard-card-title">{title}</h3>
          <p className="openui-dashboard-card-subtitle">{subtitle || "Nothing to show for this period"}</p>
        </div>
      </header>
    </section>
  );
}

export function ExpandableCard({ title, children }: { title: string; children?: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  const inline = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const expandButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    if (!expanded) return;
    const home = inline.current!;
    const panel = dialog.current!;
    const mountedCard = content.current!;
    const trigger = expandButton.current!;
    // Move the stable host, including the chart and its filters, into the native
    // top layer. React continues to reconcile its children in the same node.
    panel.appendChild(mountedCard);
    // Listen on the physical dialog so events from the moved content also stay
    // inside it when a dashboard preview is opened from the chat sheet.
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Tab") event.stopPropagation();
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.stopPropagation();
        event.preventDefault();
        setExpanded(false);
      }
      if ((event.metaKey || event.ctrlKey) && ["k", "b"].includes(event.key.toLowerCase())) {
        event.stopPropagation();
        event.preventDefault();
      }
    };
    panel.addEventListener("keydown", handleKey);
    panel.showModal();
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      panel.removeEventListener("keydown", handleKey);
      home.appendChild(mountedCard);
      panel.close();
      trigger.focus({ preventScroll: true });
    };
  }, [expanded]);

  return (
    <ExpandedCardContext.Provider value={expanded}>
      <div className="vayu-card-frame">
        <div className="vayu-card-inline" ref={inline}>
          <div className="vayu-card-content" ref={content}>{children}</div>
        </div>
        <button type="button" ref={expandButton} className="vayu-card-action" aria-label={`Expand ${title}`}
          aria-haspopup="dialog" onClick={() => setExpanded(true)}>
          <Expand size={16} aria-hidden="true" />
        </button>
        <dialog ref={dialog} className="vayu-expanded-card" aria-label={title}
          onCancel={(event) => { event.preventDefault(); setExpanded(false); }}>
          <button type="button" ref={closeButton} className="vayu-card-action" aria-label={`Close ${title}`}
            onClick={() => setExpanded(false)}>
            <X size={18} aria-hidden="true" />
          </button>
        </dialog>
      </div>
    </ExpandedCardContext.Provider>
  );
}
