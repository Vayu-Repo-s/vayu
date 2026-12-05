"use client";

import { createVisitTracker } from "./webAnalytics";

function browserSink(): BrowserTelemetry | null {
  return null;
}

export type ErrorFlow = "chat" | "import" | "export" | "reminder";

export type BrowserTelemetry = {
  initialize: () => void;
  getVisits: Parameters<typeof createVisitTracker>[0];
  captureError: (error: unknown, flow?: ErrorFlow) => void;
};

export function initializeBrowserTelemetry(): void {
  browserSink()?.initialize();
}

export const trackWebVisit = createVisitTracker(() => browserSink()?.getVisits() ?? null);

export function captureWebError(error: unknown, flow?: ErrorFlow): void {
  browserSink()?.captureError(error, flow);
}
