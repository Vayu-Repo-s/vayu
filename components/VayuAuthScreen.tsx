import type { ReactNode } from "react";
import { ThemeToggleButton } from "./ThemeToggleButton";
import { VayuWordmark } from "./VayuWordmark";

/**
 * Centered single-card shell for pre-onboarding auth routes (sign-up / sign-in).
 * Sits a crisp `1px`-bordered `440px` card (`--background`) over the calm outer
 * `--app-frame` backdrop with the `vayu.` wordmark centered at the top of the card,
 * keeping `.tw` preflight resets off Clerk's `{children}` tree.
 */
export function VayuAuthScreen({ children }: { children: ReactNode }) {
  return (
    <div className="relative isolate flex min-h-dvh min-w-0 flex-col overflow-hidden bg-app-frame text-foreground">
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        className="pointer-events-none absolute inset-0 size-full text-foreground/[0.035] select-none dark:text-foreground/[0.055]"
      >
        <defs>
          <filter
            id="vayu-auth-ambient"
            x="-20%"
            y="-20%"
            width="140%"
            height="140%"
          >
            <feGaussianBlur stdDeviation="52" />
          </filter>
        </defs>
        <g filter="url(#vayu-auth-ambient)" fill="currentColor">
          <circle cx="350" cy="430" r="210" />
          <circle cx="490" cy="240" r="145" />
          <circle cx="540" cy="650" r="175" />
          <circle cx="1030" cy="235" r="68" />
          <circle cx="995" cy="705" r="115" />
        </g>
      </svg>

      <div className="tw absolute top-3 right-4 z-20 sm:top-4 sm:right-6">
        <ThemeToggleButton />
      </div>

      <main className="relative z-10 flex min-h-dvh flex-1 items-center justify-center px-4 py-12 sm:px-6 sm:py-14">
        <div className="w-full max-w-[440px] min-w-0 rounded-xl border border-solid border-border bg-background px-6 py-8 shadow-canvas sm:px-9 sm:py-10">
          <div className="tw mb-4 flex justify-center">
            <VayuWordmark href="/" className="text-[22px]" />
          </div>

          <div className="w-full min-w-0">{children}</div>
        </div>
      </main>
    </div>
  );
}
