import type { Metadata, Viewport } from "next";
import { getAppearance } from "@/server/data";
import { KEEP_INSTALL_PROMPT } from "@/lib/keep-install-prompt";
import "./globals.css";
import { CANVAS } from "./mark";

export const metadata: Metadata = {
  title: { default: "Household Planner", template: "%s · Household Planner" },
  description: "A calm planner for a two-person household.",
  openGraph: {
    type: "website",
    siteName: "Household Planner",
    title: "Household Planner",
    description: "A calm planner for a two-person household.",
  },
  appleWebApp: { title: "Planner", statusBarStyle: "default" },
  twitter: { card: "summary_large_image" },
  robots: { index: false, follow: false },
};

// The browser's own bars can't read theme variables, so these repeat canvas from globals.css.
const CANVASES = { warm: { light: CANVAS, dark: "#1c1511" }, pink: { light: "#fbe3ea", dark: "#2b131f" } };

export async function generateViewport(): Promise<Viewport> {
  const { colorScheme, brightness } = await getAppearance();
  const { light, dark } = CANVASES[colorScheme];
  return {
    viewportFit: "cover",
    // Colors the empty page too, while the styles are still on their way.
    colorScheme: brightness === "device" ? "light dark" : brightness,
    themeColor:
      brightness === "device"
        ? [
            { media: "(prefers-color-scheme: light)", color: light },
            { media: "(prefers-color-scheme: dark)", color: dark },
          ]
        : { light, dark }[brightness],
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { colorScheme, brightness } = await getAppearance();
  return (
    <html lang="en" data-scheme={colorScheme} data-brightness={brightness}>
      <body className="min-h-svh antialiased">
        <script dangerouslySetInnerHTML={{ __html: KEEP_INSTALL_PROMPT }} />
        {children}
      </body>
    </html>
  );
}
