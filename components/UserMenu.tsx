"use client";

import { useClerk, useUser } from "@clerk/nextjs";
import {
  LogOut,
  Monitor,
  Moon,
  SlidersHorizontal,
  Sun,
  UserRound,
} from "lucide-react";
import { useThemeMode } from "@/components/ThemeMode";
import { parseThemeMode } from "@/lib/theme";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/** Up to two initials: first + last name, else the first letter of the username or email. */
export function initialsFor(user: {
  firstName?: string | null;
  lastName?: string | null;
  username?: string | null;
  email?: string | null;
}): string {
  const first = (s?: string | null) =>
    Array.from(s?.trim() ?? "")[0]?.toLocaleUpperCase() ?? "";
  const fromName = first(user.firstName) + first(user.lastName);
  return fromName || first(user.username) || first(user.email) || "?";
}

const THEME_OPTIONS = [
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
  { value: "system", label: "System", Icon: Monitor },
] as const;

/**
 * Account button: a round initials chip that opens a small menu.
 * Replaces Clerk's <UserButton>, which can't show initials instead of the
 * user's image. "Manage account" opens Clerk's own profile modal.
 */
export function UserMenu({
  onPreferences,
  className,
}: {
  /** Opens Trading preferences (onboarding profile); shown only inside the workspace. */
  onPreferences?: () => void;
  className?: string;
} = {}) {
  const { isLoaded, user } = useUser();
  const clerk = useClerk();
  const theme = useThemeMode();
  if (!isLoaded || !user) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "tw size-8 shrink-0 rounded-full bg-secondary",
          className,
        )}
      />
    );
  }
  const email = user.primaryEmailAddress?.emailAddress ?? null;
  const name = user.fullName?.trim() || user.username || email || "Account";
  const initials = initialsFor({
    firstName: user.firstName,
    lastName: user.lastName,
    username: user.username,
    email,
  });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          type="button"
          className={cn(
            "group/account size-7 shrink-0 rounded-full p-0 hover:bg-transparent max-md:size-11",
            className,
          )}
          aria-label={`Account menu for ${name}`}
          title={name}
        >
          <span className="flex size-7 items-center justify-center rounded-full bg-primary-soft text-[11px] font-medium text-primary group-hover/account:bg-primary/20 dark:text-link">
            {initials}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="grid gap-0.5 font-normal">
          <span className="truncate text-sm font-medium text-foreground">
            {name}
          </span>
          {email && email !== name && (
            <span className="truncate text-xs text-muted-foreground">
              {email}
            </span>
          )}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {onPreferences && (
          <DropdownMenuItem onSelect={onPreferences}>
            <SlidersHorizontal />
            Trading preferences
          </DropdownMenuItem>
        )}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            {theme.resolved === "dark" ? <Moon /> : <Sun />}
            Theme
            <span className="ml-auto pl-3 text-xs text-muted-foreground">
              {THEME_OPTIONS.find((o) => o.value === theme.mode)?.label}
            </span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-40">
            <DropdownMenuRadioGroup
              value={theme.mode}
              onValueChange={(value) => theme.setMode(parseThemeMode(value))}
            >
              {THEME_OPTIONS.map(({ value, label, Icon }) => (
                <DropdownMenuRadioItem key={value} value={value}>
                  <Icon />
                  {label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => clerk.openUserProfile()}>
          <UserRound />
          Manage account
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => void clerk.signOut({ redirectUrl: "/" })}
        >
          <LogOut />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
