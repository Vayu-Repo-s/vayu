"use client";

import { useEffect } from "react";
import { captureWebError } from "@/lib/browserAnalytics";
import { DEFAULT_THEME, THEME_INIT_SCRIPT } from "@/lib/theme";

const GLOBAL_ERROR_CSS = `
:root {
  color-scheme: light;
  --vayu-ge-frame: #f4f5f8;
  --vayu-ge-surface: #ffffff;
  --vayu-ge-well: #fafafb;
  --vayu-ge-border: #e6e8eb;
  --vayu-ge-ink: #171721;
  --vayu-ge-muted: #6b6f76;
  --vayu-ge-subtle: #8a8f98;
  --vayu-ge-primary: #5e6ad2;
  --vayu-ge-primary-hover: #4f5bc3;
}
html.dark {
  color-scheme: dark;
  --vayu-ge-frame: #08090a;
  --vayu-ge-surface: #18191d;
  --vayu-ge-well: #141518;
  --vayu-ge-border: #222428;
  --vayu-ge-ink: #f4f5f8;
  --vayu-ge-muted: #8a8f98;
  --vayu-ge-subtle: #62666d;
  --vayu-ge-primary: #5e6ad2;
  --vayu-ge-primary-hover: #6e7ae2;
}
*, *::before, *::after {
  box-sizing: border-box;
}
body.vayu-ge-body {
  margin: 0;
  min-height: 100dvh;
  background: var(--app-frame, var(--vayu-ge-frame));
  color: var(--foreground, var(--vayu-ge-ink));
  font-family: var(--font-inter), Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}
.vayu-ge-main {
  min-height: 100dvh;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}
.vayu-ge-card {
  width: 100%;
  max-width: 400px;
  display: flex;
  flex-direction: column;
  align-items: center;
  border-radius: 8px;
  border: 1px solid var(--border, var(--vayu-ge-border));
  background: var(--card-elevated, var(--vayu-ge-surface));
  padding: 24px;
  text-align: center;
}
.vayu-ge-icon {
  width: 40px;
  height: 40px;
  margin-bottom: 14px;
  border-radius: 8px;
  border: 1px solid var(--border, var(--vayu-ge-border));
  background: var(--card, var(--vayu-ge-well));
  color: var(--subtle-foreground, var(--vayu-ge-subtle));
  display: grid;
  place-items: center;
}
.vayu-ge-title {
  margin: 0;
  font-size: 15px;
  line-height: 1.35;
  font-weight: 600;
  letter-spacing: -0.015em;
  color: var(--foreground, var(--vayu-ge-ink));
}
.vayu-ge-copy {
  margin: 6px 0 0;
  font-size: 13px;
  line-height: 1.55;
  color: var(--muted-foreground, var(--vayu-ge-muted));
}
.vayu-ge-actions {
  margin-top: 20px;
  display: flex;
  justify-content: center;
}
.vayu-ge-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 32px;
  padding: 6px 12px;
  border-radius: 6px;
  border: 1px solid var(--primary-hover, var(--vayu-ge-primary-hover));
  background: var(--primary, var(--vayu-ge-primary));
  color: #ffffff;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
  cursor: pointer;
  transition: background-color 120ms cubic-bezier(0.2, 0, 0, 1);
}
.vayu-ge-btn:hover {
  background: var(--primary-hover, var(--vayu-ge-primary-hover));
}
.vayu-ge-btn:focus-visible {
  outline: 2px solid var(--ring, var(--vayu-ge-primary));
  outline-offset: 2px;
}
@media (max-width: 767px) {
  .vayu-ge-btn {
    min-height: 44px;
    height: 44px;
    padding-inline: 16px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .vayu-ge-btn {
    transition-duration: 0.01ms !important;
  }
}
`;

/**
 * Root-layout fallback UI (`app/global-error.tsx`, Next 16.4 `global-error` convention).
 * Renders its own `<html>`/`<body>` with inline Linear tokens so it stays styled without
 * `globals.css`, Clerk, or root providers. Never exposes error details in the UI.
 */
export default function GlobalError({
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
    <html lang="en" className={DEFAULT_THEME} data-openui-theme={DEFAULT_THEME} suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Something went wrong — Vayu</title>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <style dangerouslySetInnerHTML={{ __html: GLOBAL_ERROR_CSS }} />
      </head>
      <body className="vayu-ge-body">
        <main className="vayu-ge-main">
          <section
            role="alert"
            aria-labelledby="vayu-global-error-title"
            className="vayu-ge-card"
          >
            <span className="vayu-ge-icon" aria-hidden="true">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
            </span>
            <h1 id="vayu-global-error-title" className="vayu-ge-title">
              Something went wrong
            </h1>
            <p className="vayu-ge-copy">
              Vayu ran into an unexpected problem. Please try again.
            </p>
            <div className="vayu-ge-actions">
              <button
                type="button"
                className="vayu-ge-btn"
                onClick={() => retry ? retry() : window.location.reload()}
              >
                Try again
              </button>
            </div>
          </section>
        </main>
      </body>
    </html>
  );
}
