"use client";

import { BotIdClient } from "botid/client";
import { useState } from "react";
import { demoClient } from "@/lib/demo";
import { FULL_PAGE_ACTION } from "./full-page";

const PROTECTED = [{ path: "/api/demo", method: "POST", advancedOptions: { checkLevel: "basic" as const } }];

/** The demo's only way in. It makes a household, which takes a moment. */
export function DemoStart({ message, checkForBots }: { message?: string; checkForBots: boolean }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(message);

  async function start() {
    setBusy(true);
    setProblem(undefined);
    const failed = await demoClient.start();
    // A whole new page, so nothing of an earlier demo stays in memory. The button stays busy until it is there.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    if (!failed) return window.location.assign("/");
    setProblem(failed);
    setBusy(false);
  }

  return (
    <>
      {checkForBots && <BotIdClient protect={PROTECTED} />}
      <ul className="grid list-disc gap-2 pl-5 text-sm text-pretty">
        <li>You get a made-up household of two, Alex and Sam, and can switch between them to see what stays private.</li>
        <li>Nobody else can see it. It ends after 24 hours and is then deleted.</li>
        <li>
          <strong className="font-semibold">Please don’t enter anything real.</strong>
        </li>
      </ul>
      {problem && (
        <p role="alert" className="rounded-control bg-danger-soft px-4 py-3 text-sm text-danger">
          {problem}
        </p>
      )}
      <button type="button" onClick={start} disabled={busy} aria-busy={busy || undefined} className={`${FULL_PAGE_ACTION} disabled:cursor-default ${busy ? "waiting relative overflow-hidden" : ""}`}>
        {busy ? "Setting up your household…" : "Try the demo"}
      </button>
    </>
  );
}
