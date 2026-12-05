"use client";

import { SignIn, SignUp } from "@clerk/nextjs";
import { useSearchParams } from "next/navigation";
import { VayuAuthScreen } from "@/components/VayuAuthScreen";
import { authEntryHref, authReturnPath } from "@/lib/authEntry";

const appearance = {
  cssLayerName: "clerk-auth",
  variables: {
    colorPrimary: "var(--primary)",
    colorPrimaryForeground: "var(--primary-foreground)",
    colorBackground: "var(--background)",
    colorForeground: "var(--foreground)",
    colorMuted: "var(--muted)",
    colorMutedForeground: "var(--muted-foreground)",
    colorNeutral: "var(--foreground)",
    colorDanger: "var(--destructive)",
    colorInput: "var(--input-background)",
    colorInputForeground: "var(--foreground)",
    colorBorder: "var(--input)",
    colorRing: "var(--ring)",
    fontFamily: "var(--font-inter), Inter, -apple-system, BlinkMacSystemFont, sans-serif",
    borderRadius: "6px",
  },
  options: {
    logoPlacement: "none" as const,
    elevation: "flush" as const,
    socialButtonsVariant: "blockButton" as const,
    socialButtonsPlacement: "top" as const,
  },
  elements: {
    rootBox: "w-full max-w-full min-w-0",
    cardBox: "w-full max-w-full min-w-0 border-0 bg-transparent shadow-none ring-0",
    scrollBox: "w-full max-w-full min-w-0 rounded-none border-0 bg-transparent shadow-none",
    card: "w-full max-w-full min-w-0 gap-6 border-0 bg-transparent p-0 shadow-none",
    header: "items-center gap-1.5 text-center",
    headerTitle:
      "text-[22px] leading-[1.2] font-semibold tracking-[-0.025em] text-foreground sm:text-[24px]",
    headerSubtitle: "text-[13.5px] leading-[1.45] text-muted-foreground",
    main: "w-full max-w-full min-w-0 gap-4",
    socialButtonsRoot: "w-full max-w-full min-w-0",
    socialButtons: "w-full max-w-full min-w-0",
    socialButtonsBlockButton:
      "w-full min-h-9 rounded-md border border-solid border-input bg-card text-[13px] font-medium text-foreground shadow-none transition-colors duration-120 hover:bg-accent max-md:min-h-11",
    socialButtonsBlockButtonText: "text-[13px] font-medium",
    dividerLine: "bg-border-subtle",
    dividerText: "text-[12px] text-subtle-foreground",
    form: "w-full max-w-full min-w-0 gap-4",
    formFieldRow: "w-full max-w-full min-w-0",
    formFieldLabel: "text-[12px] font-medium text-secondary-foreground",
    formFieldInput:
      "w-full min-h-9 rounded-md border border-solid border-input bg-input-background px-3 text-[13px] text-foreground shadow-none max-md:min-h-11 max-md:text-base",
    formButtonPrimary:
      "mt-1 w-full min-h-9 rounded-md bg-primary text-[13.5px] font-medium text-primary-foreground shadow-none transition-colors duration-120 hover:bg-primary-hover active:bg-primary-active max-md:min-h-11",
    footer: "w-full max-w-full min-w-0 bg-transparent bg-none pt-1",
    footerAction: "justify-center",
    footerActionText: "text-[12.5px] text-muted-foreground",
    footerActionLink: "text-[12.5px] font-medium text-link hover:underline",
  },
};

export function VayuAuthEntry({ mode }: { mode: "sign-in" | "sign-up" }) {
  const params = useSearchParams();
  const returnPath = authReturnPath(params.get("redirect_url"));

  return (
    <VayuAuthScreen>
      {mode === "sign-up" ? (
        <SignUp
          routing="path"
          path="/sign-up"
          appearance={appearance}
          forceRedirectUrl={returnPath}
          signInForceRedirectUrl={returnPath}
          signInUrl={authEntryHref("sign-in", returnPath)}
        />
      ) : (
        <SignIn
          routing="path"
          path="/sign-in"
          appearance={appearance}
          forceRedirectUrl={returnPath}
          signUpForceRedirectUrl={returnPath}
          signUpUrl={authEntryHref("sign-up", returnPath)}
        />
      )}
    </VayuAuthScreen>
  );
}
