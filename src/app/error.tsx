"use client";

import { Crashed } from "@/components/reload";

/** The last resort, when the menu or the whole page fails. */
export default function AppError() {
  return (
    <main className="mx-auto max-w-md py-section">
      <Crashed />
    </main>
  );
}
