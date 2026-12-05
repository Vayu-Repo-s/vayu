// The one-time upload page (GET /upload?t=TOKEN on the local Vayu MCP server), the fallback when the chat host has
// no in-chat picker. An ordinary browser tab under a strict CSP: inline script and style only, same-origin fetch,
// no form posts. The link token is read from location.search and only ever sent back to this server's own routes:
// it is never logged, rendered, put in links or stored.
import "./import.css";
import "./upload.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { FilePicker, ImportReport, TRADEBOOK_HINT, checkFile, type ImportView } from "./import-report";

type Fail = { ok: false; error: { code: string; message: string } };
type Info = { ok: true; value: { status: "ready" | "used" | "expired"; journalName: string; expiresAt: number } } | Fail;
type Upload = { ok: true; journalName: string; import: ImportView } | Fail;

const token = new URLSearchParams(location.search).get("t") ?? "";
const query = `?t=${encodeURIComponent(token)}`;
const NEW_LINK = "Ask Vayu in your chat for a new link.";

async function readJson<T>(res: Response): Promise<T | Fail> {
  try {
    return (await res.json()) as T;
  } catch {
    return {
      ok: false,
      error: { code: "http", message: res.status === 413 ? "This file is over 4 MB. Export a shorter date range from Zerodha Console and import it in parts." : "Vayu couldn't reach the upload service. Try again in a moment." },
    };
  }
}

type State =
  | { kind: "loading" }
  | { kind: "closed"; message: string }
  | { kind: "ready"; journalName: string; expiresAt: number; busy: string | null; report: ImportView | null; message: string | null }
  | { kind: "done"; journalName: string; report: ImportView };

function timeLeft(expiresAt: number, now: number): string {
  const seconds = Math.max(0, Math.round((expiresAt - now) / 1000));
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m} min ${String(s).padStart(2, "0")} s` : `${s} s`;
}

function closedMessage(status: "used" | "expired"): string {
  return status === "used" ? "This upload link has already been used." : "This upload link has expired.";
}

function Page() {
  const [state, setState] = useState<State>(() => (token ? { kind: "loading" } : { kind: "closed", message: "This upload link isn't valid." }));
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetch(`/upload/info${query}`, { cache: "no-store" })
      .then((res) => readJson<Info>(res))
      .then((info) => {
        if (cancelled) return;
        if (!info.ok) setState({ kind: "closed", message: info.error.message });
        else if (info.value.status !== "ready") setState({ kind: "closed", message: closedMessage(info.value.status) });
        else setState({ kind: "ready", journalName: info.value.journalName, expiresAt: info.value.expiresAt, busy: null, report: null, message: null });
      })
      .catch(() => {
        if (!cancelled) setState({ kind: "closed", message: "Vayu couldn't reach the upload service. Is Vayu still running on this computer?" });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const expiresAt = state.kind === "ready" ? state.expiresAt : null;
  useEffect(() => {
    if (expiresAt === null) return;
    const id = window.setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= expiresAt) setState({ kind: "closed", message: closedMessage("expired") });
    }, 1000);
    return () => window.clearInterval(id);
  }, [expiresAt]);

  const upload = async (file: File) => {
    if (state.kind !== "ready") return;
    const base = state;
    const problem = checkFile(file);
    if (problem) {
      setState({ ...base, message: problem, report: null });
      return;
    }
    setState({ ...base, busy: file.name, message: null, report: null });
    let result: Upload;
    try {
      const res = await fetch(`/upload${query}`, {
        method: "POST",
        headers: { "content-type": "text/csv", "x-file-name": encodeURIComponent(file.name.slice(0, 200)) },
        body: file,
        cache: "no-store",
      });
      result = await readJson<Upload>(res);
    } catch {
      setState({ ...base, busy: null, message: "Vayu couldn't reach the upload service. Try again in a moment." });
      return;
    }
    if (!result.ok) {
      const code = result.error.code;
      if (code === "link_used" || code === "link_expired" || code === "not_found") setState({ kind: "closed", message: result.error.message });
      else setState({ ...base, busy: null, message: result.error.message });
      return;
    }
    // A file that isn't a tradebook doesn't use up the link: keep the picker.
    if (result.import.status === "failed") setState({ ...base, busy: null, report: result.import, message: null });
    else setState({ kind: "done", journalName: result.journalName, report: result.import });
  };

  return (
    <main className="up-root">
      <section className="up-card" aria-labelledby="up-title">
        <header className="up-head">
          <span className="up-mark" aria-hidden="true">
            V
          </span>
          <h1 id="up-title">Upload your Zerodha tradebook</h1>
        </header>
        <div className="vi-body">
          {state.kind === "loading" && (
            <p className="vi-muted" role="status">
              Checking your link…
            </p>
          )}
          {state.kind === "closed" && (
            <div className="vi-alert" data-tone="bad" role="alert">
              <strong>{state.message}</strong>
              <p>{NEW_LINK}</p>
            </div>
          )}
          {state.kind === "ready" && (
            <>
              <p className="vi-target">
                Import into <strong>{state.journalName}</strong>
                <span className="vi-muted"> · link works once, {timeLeft(state.expiresAt, now)} left</span>
              </p>
              {state.report && <ImportReport imp={state.report} />}
              <FilePicker disabled={!!state.busy} onFile={(f) => void upload(f)} label={state.report ? "Choose another file" : "Choose tradebook CSV"} />
              <p className="vi-muted vi-small">{TRADEBOOK_HINT} Fills already in your journal aren&apos;t added twice.</p>
              {state.busy && (
                <p className="vi-muted vi-busy" role="status">
                  Importing {state.busy}…
                </p>
              )}
              {state.message && (
                <div className="vi-alert" data-tone="bad" role="alert">
                  {state.message}
                </div>
              )}
            </>
          )}
          {state.kind === "done" && (
            <>
              <p className="vi-target">
                Imported into <strong>{state.journalName}</strong>
              </p>
              <ImportReport imp={state.report} />
              <p className="up-next">
                <strong>Go back to your chat and ask Vayu to check the import.</strong> You can close this tab.
              </p>
            </>
          )}
        </div>
      </section>
      <p className="vi-muted vi-small up-foot">P&amp;L in Vayu is realized FIFO, before charges, in INR.</p>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Page />
  </StrictMode>,
);
