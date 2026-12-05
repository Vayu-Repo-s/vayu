"use client";

import { useEffect } from "react";
import { AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { captureWebError } from "@/lib/browserAnalytics";

/**
 * Route-segment fallback UI (`app/error.tsx`, Next 16.4 `error.js` convention).
 * Renders no internal error text or digest; forwards the exception via `captureWebError`.
 */
export default function RouteError({
  error,
  retry,
}: {
  error: unknown;
  retry?: () => void;
}) {
  useEffect(() => {
    captureWebError(error);
  }, [error]);

  return (
    <main className="tw flex min-h-dvh w-full items-center justify-center bg-app-frame p-4 text-foreground">
      <section
        role="alert"
        aria-labelledby="vayu-route-error-title"
        className="flex w-full max-w-[400px] flex-col items-center rounded-lg border border-border bg-card-elevated p-6 text-center"
      >
        <span className="mb-3.5 grid size-10 place-items-center rounded-lg border border-border bg-card text-subtle-foreground">
          <AlertCircle
            className="size-4.5"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </span>
        <h1
          id="vayu-route-error-title"
          className="m-0 text-[15px] leading-snug font-semibold tracking-[-0.015em] text-foreground"
        >
          Something went wrong
        </h1>
        <p className="mt-1.5 mb-0 text-[13px] leading-relaxed text-muted-foreground">
          Vayu ran into an unexpected problem. Please try again.
        </p>
        <div className="mt-5 flex justify-center">
          <Button type="button" onClick={() => retry ? retry() : window.location.reload()}>
            Try again
          </Button>
        </div>
      </section>
    </main>
  );
}
