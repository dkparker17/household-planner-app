import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Household Planner", template: "%s · Household Planner" },
  description: "A calm planner for a two-person household.",
  openGraph: {
    type: "website",
    siteName: "Household Planner",
    title: "Household Planner",
    description: "A calm planner for a two-person household.",
  },
  twitter: { card: "summary_large_image" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { viewportFit: "cover", themeColor: "#f3e9dc" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-svh antialiased">{children}</body>
    </html>
  );
}
