"use client";

import { Moon, Sun } from "lucide-react";
import { useThemeMode } from "@/components/ThemeMode";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Quiet ghost icon button for switching between Light and Dark mode on
 * standalone pre-workspace surfaces (sign-in, sign-up, and onboarding).
 */
export function ThemeToggleButton({ className }: { className?: string }) {
  const { resolved, setMode } = useThemeMode();
  const nextMode = resolved === "dark" ? "light" : "dark";
  const label =
    resolved === "dark" ? "Switch to light mode" : "Switch to dark mode";

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      onClick={() => setMode(nextMode)}
      className={cn("text-muted-foreground hover:text-foreground", className)}
    >
      <Sun
        className="hidden size-4 dark:block"
        strokeWidth={1.75}
        aria-hidden="true"
      />
      <Moon
        className="size-4 dark:hidden"
        strokeWidth={1.75}
        aria-hidden="true"
      />
    </Button>
  );
}
