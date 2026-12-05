"use client";

import "@/lib/disable-openui-devtools";
import "@/lib/vayuDashboardLibrary";
import { createDashboardCloudFetch } from "@/lib/dashboardStreamFetch";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useUser } from "@clerk/nextjs";
import { useAction } from "convex/react";
import { ThemeProvider as DashboardThemeProvider } from "@openuidev/dashboard-library";
import {
  vayuDashboardDark,
  vayuDashboardLight,
} from "@/components/VayuThemeProvider";
import { useThemeMode } from "@/components/ThemeMode";
import {
  OpenUICloudProvider,
  type InterpreterRequest,
} from "@openuidev/react-ui/cloud";
import { api } from "@/convex/_generated/api";
import { useJournalId } from "@/components/JournalContext";
import { formatConvexError } from "@/lib/vayu";

export interface DashboardRuntimeContextValue {
  interpret: (request: InterpreterRequest) => Promise<unknown>;
  tokenError: string | null;
  listRefreshTick: number;
  dataRefreshTick: number;
  triggerListRefresh: () => void;
  triggerDataRefresh: () => void;
  resetArtifactStreams: () => void;
}

const DashboardRuntimeContext =
  createContext<DashboardRuntimeContextValue | null>(null);

export function useDashboardRuntime(): DashboardRuntimeContextValue {
  const ctx = useContext(DashboardRuntimeContext);
  if (!ctx) {
    throw new Error(
      "useDashboardRuntime must be used inside <DashboardCloudProvider>",
    );
  }
  return ctx;
}

const TOKEN_REFRESH_SKEW_SECONDS = 60;
const dashboardCloudFetch = createDashboardCloudFetch();

export function DashboardCloudProvider({ children }: { children: ReactNode }) {
  const journalId = useJournalId();
  const { resolved: themeMode } = useThemeMode();
  const { user } = useUser();
  const userId = user?.id ?? "anon";

  const getFrontendToken = useAction(api.dashboards.frontendToken);
  const runInterpret = useAction(api.dashboards.interpret);

  const [tokenError, setTokenError] = useState<string | null>(null);
  const [listRefreshTick, setListRefreshTick] = useState(0);
  const [dataRefreshTick, setDataRefreshTick] = useState(0);
  const [cloudEpoch, setCloudEpoch] = useState(0);

  const tokenCacheRef = useRef<{
    userId: string;
    token: string;
    expiresAt: number;
  } | null>(null);
  const inflightTokenRef = useRef<{
    userId: string;
    promise: Promise<string>;
  } | null>(null);

  const readToken = useCallback(async (): Promise<string> => {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const cached = tokenCacheRef.current;
    if (
      cached &&
      cached.userId === userId &&
      nowSeconds < cached.expiresAt - TOKEN_REFRESH_SKEW_SECONDS
    ) {
      return cached.token;
    }

    const inflight = inflightTokenRef.current;
    if (inflight && inflight.userId === userId) {
      return inflight.promise;
    }

    const promise = (async () => {
      try {
        const result = await getFrontendToken({ journalId });
        tokenCacheRef.current = {
          userId,
          token: result.token,
          expiresAt: result.expires_at,
        };
        setTokenError(null);
        return result.token;
      } catch (err) {
        tokenCacheRef.current = null;
        const message = formatConvexError(err);
        setTokenError(message);
        throw new Error(message);
      } finally {
        if (inflightTokenRef.current?.userId === userId) {
          inflightTokenRef.current = null;
        }
      }
    })();

    inflightTokenRef.current = { userId, promise };
    return promise;
  }, [getFrontendToken, journalId, userId]);

  const interpret = useCallback(
    async (request: InterpreterRequest): Promise<unknown> => {
      try {
        return await runInterpret({ journalId, request });
      } catch (err) {
        throw new Error(formatConvexError(err));
      }
    },
    [journalId, runInterpret],
  );

  const triggerListRefresh = useCallback(() => {
    setListRefreshTick((n) => n + 1);
  }, []);

  const triggerDataRefresh = useCallback(() => {
    setDataRefreshTick((n) => n + 1);
  }, []);

  const resetArtifactStreams = useCallback(() => {
    setCloudEpoch((n) => n + 1);
  }, []);

  const runtimeValue = useMemo<DashboardRuntimeContextValue>(
    () => ({
      interpret,
      tokenError,
      listRefreshTick,
      dataRefreshTick,
      triggerListRefresh,
      triggerDataRefresh,
      resetArtifactStreams,
    }),
    [
      interpret,
      tokenError,
      listRefreshTick,
      dataRefreshTick,
      triggerListRefresh,
      triggerDataRefresh,
      resetArtifactStreams,
    ],
  );

  return (
    <DashboardThemeProvider
      mode={themeMode}
      lightTheme={vayuDashboardLight}
      darkTheme={vayuDashboardDark}
    >
      <OpenUICloudProvider
        key={`${userId}:${cloudEpoch}`}
        token={readToken}
        pollInterval={30_000}
        fetch={dashboardCloudFetch}
      >
        <DashboardRuntimeContext.Provider value={runtimeValue}>
          {children}
        </DashboardRuntimeContext.Provider>
      </OpenUICloudProvider>
    </DashboardThemeProvider>
  );
}
