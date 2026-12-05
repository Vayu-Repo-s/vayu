import { initializeBrowserTelemetry } from "./lib/browserAnalytics";

// Runs before hydration, so root-layout and early browser failures are covered.
try {
  initializeBrowserTelemetry();
} catch {
  // A blocked analytics SDK must never prevent the app loading.
}
