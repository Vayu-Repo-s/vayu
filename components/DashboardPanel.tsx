"use client";

import { Button } from "@/components/ui/button";
import "@/lib/disable-openui-devtools";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAction, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useJournalId } from "@/components/JournalContext";
import { OpenChartDayContext } from "@/components/dashboard-charts/ChartDayContext";
import { vayuDashboardLibrary as library } from "@/lib/vayuDashboardLibrary";
import {
  LiveArtifactRenderer,
  useArtifactRenderer,
} from "@openuidev/react-ui/cloud";
import { useDashboardRuntime } from "@/components/DashboardCloudProvider";
import { OverviewPanel } from "@/components/OverviewPanel";
import { JournalErrorBoundary } from "@/components/JournalErrorBoundary";
import { PageHeader, ViewBody } from "@/components/PageHeader";
import {
  Icon,
  Skeleton,
  useConfirm,
  useJournalActions,
} from "@/components/JournalUI";
import { formatConvexError } from "@/lib/vayu";
import { useFollowDashboardEdits } from "@/components/useFollowDashboardEdits";

/** Lives in the renderer's Chrome slot so recovery stays visible even without content. */
function DashboardChrome({
  onRefresh,
  onMissing,
  onRetryMissing,
  fallback,
}: {
  onRefresh: () => void;
  onMissing?: () => void;
  onRetryMissing: () => void;
  fallback: ReactNode;
}) {
  const { title, isStreaming, isPending, isFetching, error, retry } =
    useArtifactRenderer();
  const { tokenError, resetArtifactStreams } = useDashboardRuntime();
  const missing = error?.source === "artifact" && error.code === "not-found";
  useEffect(() => {
    if (missing) onMissing?.();
  }, [missing, onMissing]);
  const message = error?.message || tokenError;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="m-0 text-[15px] font-semibold tracking-[-0.015em] text-foreground">
            {title || "Your live dashboard"}
          </h2>
          <LiveArtifactRenderer.ChromeLoader />
          <LiveArtifactRenderer.EditedNotice />
        </div>
        <Button
          variant="outline"
          size="sm"
          type="button"
          disabled={isFetching && !isStreaming && !isPending && !error}
          onClick={() => {
            if (isPending || isStreaming || error || tokenError)
              resetArtifactStreams();
            if (error && retry) retry();
            else onRefresh();
          }}
        >
          {isFetching && !isStreaming && !isPending
            ? "Refreshing…"
            : "Refresh data"}
        </Button>
      </div>
      {message && (
        <div
          className="mb-3 rounded-lg border border-loss/25 bg-loss-soft px-3.5 py-2.5 text-xs text-loss"
          role="alert"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 wrap-anywhere">
              {missing
                ? onMissing
                  ? "Your dashboard is unavailable. Vayu is checking whether it needs rebuilding."
                  : "Your saved dashboard is unavailable. Your weekly snapshot is below."
                : message}
            </span>
            <Button
              variant="outline"
              size="sm"
              type="button"
              onClick={() => {
                if (missing) onRetryMissing();
                else {
                  resetArtifactStreams();
                  if (retry) retry();
                  else onRefresh();
                }
              }}
            >
              Retry
            </Button>
          </div>
        </div>
      )}
      <LiveArtifactRenderer.Content>
        <LiveArtifactRenderer.Pending />
        <LiveArtifactRenderer.Loading />
      </LiveArtifactRenderer.Content>
      {(message || isPending || isStreaming) && fallback}
    </>
  );
}

type DashboardProps = {
  week: string;
  onSelectWeek: (date: string) => void;
  onOpenDay: (date: string) => void;
  banner?: ReactNode;
};

export function DashboardPanel(props: DashboardProps) {
  // Daily charts in this dashboard open the day they show when clicked.
  return (
    <OpenChartDayContext.Provider value={props.onOpenDay}>
      <LiveDashboard {...props} />
    </OpenChartDayContext.Provider>
  );
}

function LiveDashboard({
  week,
  onSelectWeek,
  onOpenDay,
  banner,
}: DashboardProps) {
  const journalId = useJournalId();
  const main = useQuery(api.dashboards.getMain, { journalId });
  const ensureMain = useAction(api.dashboards.ensureMain);
  const resetMain = useAction(api.dashboards.resetMain);
  const { interpret, dataRefreshTick, resetArtifactStreams } =
    useDashboardRuntime();
  const { askVayu } = useJournalActions();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<{
    message: string;
    dashboardId: string | null;
    editedAt: number | null;
  } | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const initialAttempt = useRef(false);
  const missingAttempts = useRef(new Set<string>());
  const inFlight = useRef(false);
  const lastAction = useRef<"ensure" | "rebuild" | "reset">("ensure");
  const dashboardId = main?.dashboardId ?? null;
  const lastEditedAt = main?.lastEditedAt ?? null;
  // A pin, unpin or chat edit shows at once (backend.md §7.15).
  useFollowDashboardEdits(dashboardId, lastEditedAt);
  const run = useCallback(
    async (kind: "ensure" | "rebuild" | "reset") => {
      if (inFlight.current) return;
      inFlight.current = true;
      lastAction.current = kind;
      setBusy(true);
      setActionError(null);
      try {
        if (kind === "reset") {
          await resetMain({ journalId });
        } else {
          const result = await ensureMain(
            kind === "rebuild"
              ? { journalId, forceRebuild: true }
              : { journalId },
          );
          if (
            kind === "rebuild" &&
            result.status === "ready" &&
            result.dashboardId === dashboardId
          ) {
            resetArtifactStreams();
          }
        }
        setRefreshNonce((n) => n + 1);
      } catch (error) {
        setActionError({
          message: formatConvexError(error),
          dashboardId,
          editedAt: lastEditedAt,
        });
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    },
    [
      dashboardId,
      ensureMain,
      journalId,
      lastEditedAt,
      resetArtifactStreams,
      resetMain,
    ],
  );
  useEffect(() => {
    if (main?.status !== "none" || initialAttempt.current) return;
    initialAttempt.current = true;
    // The ref is set synchronously before the action, including StrictMode effect replay.
    void run("ensure");
  }, [main?.status, run]);
  const onMissing = useCallback(() => {
    if (
      !dashboardId ||
      missingAttempts.current.has(dashboardId) ||
      inFlight.current
    )
      return;
    missingAttempts.current.add(dashboardId);
    void run("rebuild");
  }, [dashboardId, run]);
  const fallback = (
    <div className="vayu-dashboard-fallback grid gap-3">
      <span className="text-xs text-muted-foreground">
        Your weekly journal is available below while the live dashboard loads or
        recovers. Its week selection is independent of your dashboard’s period
        filter.
      </span>
      <JournalErrorBoundary label="Weekly snapshot">
        <OverviewPanel
          week={week}
          onSelectWeek={onSelectWeek}
          onOpenDay={onOpenDay}
        />
      </JournalErrorBoundary>
    </div>
  );
  const provisioning = main?.status === "provisioning";
  const resetting = provisioning && main.building === "reset";
  const staleActionError = Boolean(
    actionError &&
    main?.status === "ready" &&
    !main.lastError &&
    (dashboardId !== actionError.dashboardId ||
      lastEditedAt !== actionError.editedAt),
  );
  const visibleActionError =
    actionError && !staleActionError ? actionError.message : null;
  const failure = visibleActionError || main?.lastError;
  return (
    <>
      <PageHeader title="Live dashboard" variant="hero">
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              type="button"
              onClick={() => askVayu("Help me customize my dashboard")}
            >
              <Icon name="chat" size={14} />
              Ask Vayu
            </Button>
            <Button
              variant="outline"
              size="sm"
              type="button"
              disabled={!main || provisioning || busy}
              onClick={async () => {
                if (
                  await confirm({
                    title: "Reset dashboard to default?",
                    description:
                      "Replace your custom layout with the default P&L, trading activity and trade-limit view. Your journal records and pinned charts stay.",
                    action: "Reset to default",
                  })
                )
                  void run("reset");
              }}
            >
              Reset to default
            </Button>
          </div>
          <div
            className="flex flex-wrap gap-1.5"
            aria-label="Customize your dashboard"
          >
            {[
              "Switch P&L to a line chart",
              "Remove P&L and show trades opened by day",
              "Show this month",
            ].map((prompt) => (
              <Button
                variant="outline"
                size="sm"
                type="button"
                key={prompt}
                className="h-auto min-h-7 py-1 text-left text-xs font-normal whitespace-normal text-muted-foreground hover:text-foreground max-md:min-h-11"
                onClick={() => askVayu(prompt)}
              >
                {prompt}
                <span aria-hidden="true"> ↗</span>
              </Button>
            ))}
          </div>
        </div>
      </PageHeader>
      <ViewBody className="space-y-4">
        {banner}
        {main === undefined ? (
          <Skeleton label="Loading your dashboard" />
        ) : (
          <>
            {(main.status === "none" || provisioning || busy) && (
              <div
                className="vayu-dashboard-status grid gap-1 rounded-lg border border-border bg-card px-3.5 py-2.5 text-xs"
                role="status"
              >
                <span className="font-medium text-foreground">
                  {resetting
                    ? "Resetting dashboard to default…"
                    : dashboardId
                      ? "Updating your dashboard…"
                      : "Setting up your live dashboard…"}
                </span>
                <p className="m-0 text-muted-foreground">
                  {resetting
                    ? "Your current layout stays available until the default is ready."
                    : "You can keep reviewing your journal while Vayu prepares the layout."}
                </p>
              </div>
            )}
            {failure && (
              <div
                className="vayu-dashboard-status flex flex-wrap items-center justify-between gap-2 rounded-lg border border-loss/25 bg-loss-soft px-3.5 py-2.5 text-xs text-loss"
                role="alert"
              >
                <p className="m-0 min-w-0 wrap-anywhere">{failure}</p>
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  disabled={busy || provisioning}
                  onClick={() =>
                    void run(
                      visibleActionError
                        ? lastAction.current
                        : dashboardId
                          ? "reset"
                          : "ensure",
                    )
                  }
                >
                  Retry
                </Button>
              </div>
            )}
            {dashboardId ? (
              <>
                <section
                  className="dashboard-panel-shell tw flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-card-elevated p-4"
                  aria-label="Main live dashboard"
                >
                  <div className="dashboard-render-host">
                    <LiveArtifactRenderer
                      key={`${dashboardId}:${refreshNonce}:${dataRefreshTick}`}
                      id={dashboardId}
                      preview={false}
                      library={library}
                      interpreter={interpret}
                      pollInterval={30_000}
                    >
                      <LiveArtifactRenderer.Chrome>
                        <DashboardChrome
                          onRefresh={() => setRefreshNonce((n) => n + 1)}
                          onMissing={onMissing}
                          onRetryMissing={() => {
                            resetArtifactStreams();
                            void run("rebuild");
                          }}
                          fallback={fallback}
                        />
                      </LiveArtifactRenderer.Chrome>
                    </LiveArtifactRenderer>
                  </div>
                </section>
                <p className="m-0 text-xs text-muted-foreground">
                  Realized P&amp;L is before charges. Incomplete values remain
                  labeled. Data refreshes when loaded or refreshed.
                </p>
              </>
            ) : (
              fallback
            )}
          </>
        )}
      </ViewBody>
    </>
  );
}
