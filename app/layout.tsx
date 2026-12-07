import { Suspense } from "react";
import { Inter } from "next/font/google";
import { VayuThemeProvider } from "@/components/VayuThemeProvider";
import { ThemeModeProvider } from "@/components/ThemeMode";
import { DEFAULT_THEME, FAVICON_HREFS, FAVICON_ID, THEME_INIT_SCRIPT } from "@/lib/theme";
import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import { ConvexClientProvider } from "@/components/ConvexClientProvider";
import { WebAnalytics } from "@/components/WebAnalytics";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  // Variable font with the optical-size axis: `opsz` 32 renders Inter Display.
  axes: ["opsz"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Vayu — Trading Journal",
  description: "Your trading journal, reviews, habits, and live dashboards.",
  icons: {
    apple: { url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The inline script sets the stored theme on <html> before paint (vayu.theme.v1), so the
    // server's default attributes may differ from the DOM React hydrates.
    <html lang="en" className={DEFAULT_THEME} data-openui-theme={DEFAULT_THEME} suppressHydrationWarning>
      <head>
        <link
          id={FAVICON_ID}
          rel="icon"
          href={FAVICON_HREFS[DEFAULT_THEME]}
          sizes="16x16 32x32 48x48"
          suppressHydrationWarning
        />
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className={inter.variable}>
        <ThemeModeProvider>
          <VayuThemeProvider>
            <TooltipProvider delayDuration={300}>
              <Suspense
                fallback={
                  <div className="loading-shell">Connecting your journal…</div>
                }
              >
                <ClerkProvider appearance={{ cssLayerName: "clerk-auth" }}>
                  <WebAnalytics />
                  <ConvexClientProvider>{children}</ConvexClientProvider>
                </ClerkProvider>
              </Suspense>
            </TooltipProvider>
          </VayuThemeProvider>
        </ThemeModeProvider>
      </body>
    </html>
  );
}
