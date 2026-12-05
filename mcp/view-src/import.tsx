// Vayu MCP Apps view: the in-chat tradebook picker (ui://vayu/import.html), opened by vayu_import_tradebook.
// The trader picks or drops the Zerodha tradebook CSV; the view reads it and sends it through the app-only tool
// vayu_import_file (the model never handles CSV text). Then it shows the import report and the week it covers on the
// saved dashboard, and gives the model the tool's own readable summary via updateModelContext.
// The one-time upload URL in the tool result is the fallback for hosts without this view: it is never shown here.
import "@/lib/disable-openui-devtools";
import "@/app/globals.css";
import "./view.css";
import "./import.css";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { DashboardBody, DashboardTheme, isShowDashboardResult, type ShowDashboardResult } from "./dashboard";
import { Actions, app, callAppResult, connectHost, resultText, useHostState } from "./host";
import { FilePicker, ImportReport, MAX_BYTES, TOO_LARGE, TRADEBOOK_HINT, checkFile, type ImportView } from "./import-report";

interface ImportStart {
  journal: { id: string; name: string };
  maxBytes?: number;
}

type ImportResult = ShowDashboardResult & { import: ImportView | null };

function isImportStart(value: unknown): value is ImportStart {
  const v = value as ImportStart | null;
  return !!v && typeof v === "object" && !!v.journal?.id && typeof v.journal.name === "string" && "upload" in v;
}

type Phase = { kind: "pick" } | { kind: "busy"; fileName: string } | { kind: "done"; result: ImportResult };

function Importer({ start }: { start: ImportStart }) {
  const [phase, setPhase] = useState<Phase>({ kind: "pick" });
  const [message, setMessage] = useState<string | null>(null);
  const limit = Math.min(start.maxBytes ?? MAX_BYTES, MAX_BYTES);

  const importFile = async (file: File) => {
    const problem = file.size > limit ? TOO_LARGE : checkFile(file);
    if (problem) {
      setMessage(problem);
      return;
    }
    setMessage(null);
    setPhase({ kind: "busy", fileName: file.name });
    try {
      const csv = await file.text();
      const result = await callAppResult("vayu_import_file", { journalId: start.journal.id, csv, fileName: file.name.slice(0, 200) });
      const structured = result.structuredContent as ImportResult;
      // The tool's text already summarises the import and the week's figures: that is what the model should know.
      void app.updateModelContext({ content: [{ type: "text", text: resultText(result) }] }).catch(() => undefined);
      setPhase({ kind: "done", result: structured });
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Vayu couldn't import that file. Try again in a moment.");
      setPhase({ kind: "pick" });
    }
  };

  const imp = phase.kind === "done" ? phase.result.import : null;
  const imported = phase.kind === "done" && imp?.status === "completed";
  const showPicker = !imported;

  return (
    <>
      <section className="mcp-board" aria-label="Import a Zerodha tradebook">
        <div className="vi-head">
          <h2>Import Zerodha tradebook</h2>
          <Actions />
        </div>
        <div className="vi-body">
          <p className="vi-target">
            Importing into <strong>{start.journal.name}</strong>
          </p>
          {imp && <ImportReport imp={imp} />}
          {showPicker && (
            <>
              <FilePicker
                disabled={phase.kind === "busy"}
                onFile={(f) => void importFile(f)}
                label={imp ? "Choose another file" : "Choose tradebook CSV"}
              />
              <p className="vi-muted vi-small">{TRADEBOOK_HINT} Fills already in your journal aren&apos;t added twice.</p>
            </>
          )}
          {phase.kind === "busy" && (
            <p className="vi-muted vi-busy" role="status">
              Importing {phase.fileName}…
            </p>
          )}
          {message && (
            <div className="vi-alert" data-tone="bad" role="alert">
              {message}
            </div>
          )}
          {imported && (
            <button type="button" className="mcp-button vi-again" onClick={() => setPhase({ kind: "pick" })}>
              Import another file
            </button>
          )}
        </div>
      </section>
      {imported && phase.kind === "done" && isShowDashboardResult(phase.result) && <DashboardBody data={phase.result} />}
    </>
  );
}

function Root() {
  const { data, error, displayMode } = useHostState();
  return (
    <DashboardTheme>
      <main className="mcp-root" data-mode={displayMode}>
        {error ? (
          <div className="box error" role="alert">
            {error}
          </div>
        ) : !isImportStart(data) ? (
          <p className="muted mcp-loading" role="status">
            Getting the import ready…
          </p>
        ) : (
          <Importer key={data.journal.id} start={data} />
        )}
      </main>
    </DashboardTheme>
  );
}

connectHost((structured) => (isImportStart(structured) ? structured : null));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
