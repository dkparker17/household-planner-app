"use client";

import AppError from "./error";
import "./globals.css";

/** The last resort, when even the frame around every page fails. It replaces that frame, so it brings its own. */
export default function GlobalError() {
  return (
    <html lang="en">
      <body className="min-h-svh antialiased">
        <title>Something went wrong</title>
        <AppError />
      </body>
    </html>
  );
}
