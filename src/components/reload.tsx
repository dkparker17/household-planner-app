"use client";

import { catchError } from "next/error";
import { Button } from "./button";

/** Loads the page again from the server, which also brings in a newer version of the app. */
export function ReloadButton({ className = "" }: { className?: string }) {
  return (
    <Button className={className} onClick={() => window.location.reload()}>
      Reload
    </Button>
  );
}

/** Shown in place of a part of the page that failed. */
export function Crashed() {
  return (
    <div role="alert" className="m-gutter rounded-panel bg-danger-soft p-panel text-sm text-danger">
      <p>Something went wrong showing this. Anything already saved is safe.</p>
      <ReloadButton className="mt-3 text-ink" />
    </div>
  );
}

/** Keeps a failure inside it from taking down the rest of the page. */
export const Contain = catchError(() => <Crashed />);
