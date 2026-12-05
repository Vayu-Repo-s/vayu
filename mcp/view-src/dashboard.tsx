// The saved OpenUI dashboard inside an MCP Apps host, shared by dashboard.html and import.html. Same renderer and
// component library as the web dashboard; the frontend token and the interpreter go through the MCP host bridge
// (app-only tools vayu_dashboard_session / vayu_dashboard_query), never Convex directly.
// Security: the OpenUI token stays in memory only (never logged, put in the DOM/URLs or sent to the model).
import { ThemeProvider as DashboardThemeProvider } from "@openuidev/dashboard-library";
import {
  LiveArtifactRenderer,
  OpenUICloudProvider,
  useArtifactRenderer,
  type InterpreterRequest,
} from "@openuidev/react-ui/cloud";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { vayuDashboardLight } from "@/components/VayuThemeProvider";
import { createDashboardCloudFetch } from "@/lib/dashboardStreamFetch";
import { vayuDashboardLibrary as library } from "@/lib/vayuDashboardLibrary";
import { formatShortDate, isIsoDate } from "@/lib/vayu";
import { Actions, callApp } from "./host";

const TOKEN_REFRESH_SKEW_SECONDS = 60;
const cloudFetch = createDashboardCloudFetch();

type PnlStatus = "complete" | "partial" | "unknown" | "none" | string;

interface PnlDay {
  date: string;
  weekday?: string;
  realizedRupees: number | null;
  pnlStatus?: PnlStatus;
  pnlLabel?: string;
}

interface ActivityDay {
  date: string;
  tradesOpened?: number;
}

export interface ShowDashboardResult {
  journal: { id: string; name: string; status: string };
  dashboard: { status: "none" | "provisioning" | "ready" | "failed" | string; dashboardId?: string | null };
  pnl?: {
    fromDate?: string;
    toDate?: string;
    pnlLabel?: string;
    pnlStatus?: PnlStatus;
    rangeNote?: string | null;
    days?: PnlDay[];
  };
  activity?: { countingRuleText?: string; totals?: { tradesOpened?: number }; days?: ActivityDay[] };
  tradeLimit?: unknown;
  webUrl: string;
  request?: { period?: string | null; fromDate?: string | null; toDate?: string | null };
}

interface Session {
  journalId: string;
  dashboardId: string | null;
  status: string;
  token: string;
  expiresAt: number;
}

export function isShowDashboardResult(value: unknown): value is ShowDashboardResult {
  const v = value as ShowDashboardResult | null;
  return !!v && typeof v === "object" && !!v.journal?.id && !!v.dashboard && typeof v.webUrl === "string";
}

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2 });

function dayPnl(day: PnlDay): string {
  if (day.realizedRupees === null || day.realizedRupees === undefined) {
    return day.pnlStatus === "unknown" ? "Unknown" : "—";
  }
  const text = inr.format(Math.abs(day.realizedRupees));
  const signed = day.realizedRupees < 0 ? `−${text}` : text;
  return day.pnlStatus === "partial" ? `${signed} (partial)` : signed;
}

/** Shown when no saved layout is ready: builds are AI actions and Pro-gated, so they happen only in the app. */
export function Fallback({ data, note }: { data: ShowDashboardResult; note: string }) {
  const trades = new Map((data.activity?.days ?? []).map((d) => [d.date, d.tradesOpened ?? 0]));
  const days = data.pnl?.days ?? [];
  return (
    <section className="mcp-board" aria-label="Dashboard summary">
      <div className="mcp-fallback">
      <div className="mcp-fallback-head">
        <h2>{data.journal.name || "Your Vayu dashboard"}</h2>
        <Actions webUrl={data.webUrl} />
      </div>
      <p className="muted">{note}</p>
      {data.pnl?.pnlLabel && (
        <p className="mcp-total">
          <strong>Realized P&amp;L:</strong> {data.pnl.pnlLabel}
        </p>
      )}
      {data.pnl?.rangeNote && <p className="muted">{data.pnl.rangeNote}</p>}
      {days.length > 0 ? (
        <table className="mcp-days">
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">Realized P&amp;L</th>
              <th scope="col">Trades opened</th>
            </tr>
          </thead>
          <tbody>
            {days.map((day) => (
              <tr key={day.date}>
                <td>
                  <time dateTime={day.date} title={day.date}>
                    {isIsoDate(day.date) ? formatShortDate(day.date) : day.date}
                  </time>
                </td>
                <td title={day.pnlLabel} data-tone={day.realizedRupees == null ? "warning" : day.realizedRupees < 0 ? "bad" : "good"}>
                  {dayPnl(day)}
                </td>
                <td>{trades.get(day.date) ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted">No trading days in this period.</p>
      )}
      <p className="muted small">P&amp;L is realized FIFO, before charges. Unknown P&amp;L is never counted as ₹0.</p>
      </div>
    </section>
  );
}

function Chrome({ onRefresh, tokenError, webUrl }: { onRefresh: () => void; tokenError: string | null; webUrl: string }) {
  const { title, isStreaming, isPending, isFetching, error, retry } = useArtifactRenderer();
  const message = error?.message || tokenError;
  const busy = isFetching && !isStreaming && !isPending && !error;
  return (
    <>
      <div className="mcp-head">
        <div className="mcp-title">
          <h2>{title || "Your live dashboard"}</h2>
          <LiveArtifactRenderer.ChromeLoader />
        </div>
        <Actions webUrl={webUrl} busy={busy} onRefresh={() => (error && retry ? retry() : onRefresh())} />
      </div>
      {message && (
        <div className="box error mcp-board-alert" role="alert">
          {message}
        </div>
      )}
      <LiveArtifactRenderer.Content>
        <LiveArtifactRenderer.Pending />
        <LiveArtifactRenderer.Loading />
      </LiveArtifactRenderer.Content>
    </>
  );
}

function LiveDashboard({ data }: { data: ShowDashboardResult }) {
  const journalId = data.journal.id;
  const [session, setSession] = useState<Session | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const tokenRef = useRef<{ token: string; expiresAt: number } | null>(null);
  const inflightRef = useRef<Promise<string> | null>(null);

  const loadSession = useCallback(async (): Promise<Session> => {
    const s = await callApp<Session>("vayu_dashboard_session", { journalId });
    tokenRef.current = { token: s.token, expiresAt: s.expiresAt };
    return s;
  }, [journalId]);

  useEffect(() => {
    let cancelled = false;
    loadSession()
      .then((s) => {
        if (!cancelled) {
          setSession({ ...s, token: "" }); // keep the token out of React state
          setTokenError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setTokenError(err instanceof Error ? err.message : "Vayu couldn't open your dashboard.");
      });
    return () => {
      cancelled = true;
    };
  }, [loadSession]);

  const readToken = useCallback(async (): Promise<string> => {
    const now = Math.floor(Date.now() / 1000);
    const cached = tokenRef.current;
    if (cached && now < cached.expiresAt - TOKEN_REFRESH_SKEW_SECONDS) return cached.token;
    if (inflightRef.current) return inflightRef.current;
    const promise = loadSession()
      .then((s) => {
        setTokenError(null);
        return s.token;
      })
      .catch((err: unknown) => {
        tokenRef.current = null;
        const message = err instanceof Error ? err.message : "Vayu couldn't open your dashboard.";
        setTokenError(message);
        throw new Error(message);
      })
      .finally(() => {
        inflightRef.current = null;
      });
    inflightRef.current = promise;
    return promise;
  }, [loadSession]);

  const interpret = useCallback(
    async (request: InterpreterRequest): Promise<unknown> => {
      const { result } = await callApp<{ result: unknown }>("vayu_dashboard_query", { journalId, request });
      return result;
    },
    [journalId],
  );

  const period = data.request?.period;
  const initialState = useMemo(() => (period ? { $period: period } : undefined), [period]);

  if (!session) {
    return tokenError ? (
      <Fallback data={data} note={`Your saved dashboard couldn't be opened here (${tokenError}). This period's numbers:`} />
    ) : (
      <p className="muted mcp-loading" role="status">
        Opening your dashboard…
      </p>
    );
  }

  if (session.status !== "ready" || !session.dashboardId) {
    return <Fallback data={data} note={notReadyNote(session.status)} />;
  }

  return (
    <OpenUICloudProvider token={readToken} pollInterval={30_000} fetch={cloudFetch}>
      <section className="mcp-board" aria-label="Saved live dashboard">
        <div className="dashboard-render-host">
          <LiveArtifactRenderer
            key={`${session.dashboardId}:${refresh}`}
            id={session.dashboardId}
            preview={false}
            library={library}
            interpreter={interpret}
            initialState={initialState}
            pollInterval={30_000}
          >
            <LiveArtifactRenderer.Chrome>
              <Chrome onRefresh={() => setRefresh((n) => n + 1)} tokenError={tokenError} webUrl={data.webUrl} />
            </LiveArtifactRenderer.Chrome>
          </LiveArtifactRenderer>
        </div>
      </section>
      <p className="muted small mcp-note">
        Realized P&amp;L is FIFO, before charges, in INR. Incomplete values stay labeled; unknown P&amp;L is never ₹0.
      </p>
    </OpenUICloudProvider>
  );
}

export function notReadyNote(status: string): string {
  if (status === "provisioning") return "Your dashboard is still being built in Vayu. Here are this period's numbers meanwhile.";
  if (status === "failed") return "Your saved dashboard couldn't be built. Open Vayu to retry. This period's numbers:";
  return "You don't have a saved dashboard yet. Open Vayu to create one. This period's numbers:";
}


/** The board for a dashboard result: the live layout when it can show the requested period, else the day table. */
export function DashboardBody({ data }: { data: ShowDashboardResult }) {
  if (data.dashboard.status !== "ready") return <Fallback data={data} note={notReadyNote(data.dashboard.status)} />;
  // The layout's period picker only knows this/last week and month: a custom range (an older imported week, or
  // fromDate/toDate) would silently show this week, so show that range's days instead.
  if (!data.request?.period && data.request?.fromDate) {
    return (
      <Fallback
        data={data}
        note={`Your saved dashboard covers this week, last week, this month and last month. Here are ${rangeLabel(data)}:`}
      />
    );
  }
  return <LiveDashboard key={`${data.journal.id}:${data.request?.period ?? ""}`} data={data} />;
}

function rangeLabel(data: ShowDashboardResult): string {
  const from = data.request?.fromDate ?? data.pnl?.fromDate;
  const to = data.request?.toDate ?? data.pnl?.toDate;
  const fmt = (d: string) => (isIsoDate(d) ? formatShortDate(d) : d);
  return from && to ? `the days from ${fmt(from)} to ${fmt(to)}` : "the days you asked for";
}

export function DashboardTheme({ children }: { children: ReactNode }) {
  return (
    <DashboardThemeProvider mode="light" lightTheme={vayuDashboardLight}>
      {children}
    </DashboardThemeProvider>
  );
}
