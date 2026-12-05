// Vayu MCP Apps view: the trader's saved OpenUI dashboard inside Claude/ChatGPT (vayu_mcp.md, "First feature to
// validate"). Opened by vayu_show_dashboard and vayu_import_status. The board itself lives in ./dashboard.tsx.
import "@/lib/disable-openui-devtools";
import "@/app/globals.css";
import "./view.css";
import { StrictMode, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { isShowDashboardResult } from "./dashboard";
import { Review, useReviewTheme, type ReviewResult } from "./review";
import "./review.css";
import { connectHost, useHostState } from "./host";

function Root() {
  const { data, error, displayMode } = useHostState();
  const theme = useReviewTheme();
  // The page itself must carry the theme: an iframe whose color-scheme differs from the host page gets an opaque
  // (white) canvas behind it, so a dark view would sit on a white strip inside Claude/ChatGPT.
  useLayoutEffect(() => {
    document.documentElement.style.colorScheme = theme;
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  return (

      <main className="mcp-root review-root" data-theme={theme} data-mode={displayMode}>
        {error ? (
          <div className="box error" role="alert">
            {error}
          </div>
        ) : !isShowDashboardResult(data) ? (
          <p className="muted mcp-loading" role="status">
            Loading your Vayu dashboard…
          </p>
        ) : (
          <Review key={JSON.stringify([data.journal.id, data.request, data.pnl, data.activity, data.tradeLimit, data.dashboard])} initial={data as ReviewResult} theme={theme} />
        )}
      </main>

  );
}

connectHost((structured) => (isShowDashboardResult(structured) ? structured : null));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
