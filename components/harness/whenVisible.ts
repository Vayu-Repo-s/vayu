/** The part of `document` that `whenVisible` uses, so tests can stub it. */
export interface VisibilityDoc {
  readonly hidden: boolean;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

/**
 * Runs `fn` now if the page is visible, otherwise once it next becomes
 * visible. Returns a cleanup that cancels a call still waiting.
 */
export function whenVisible(doc: VisibilityDoc, fn: () => void): () => void {
  if (!doc.hidden) {
    fn();
    return () => {};
  }
  const onVisible = () => {
    if (doc.hidden) return;
    doc.removeEventListener("visibilitychange", onVisible);
    fn();
  };
  doc.addEventListener("visibilitychange", onVisible);
  return () => doc.removeEventListener("visibilitychange", onVisible);
}
