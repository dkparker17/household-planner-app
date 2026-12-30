"use client";

import { useEffect, useState } from "react";
import { useInstallDismissed } from "@/lib/browser-state";
import { askToInstall, useInstallWay } from "@/lib/install";
import { Button } from "./button";
import { Card } from "./card";
import { Dialog } from "./dialog";
import { useToast } from "./toasts";

const STEPS = {
  iphone: [
    "Press Share, the square with an arrow. If you don’t see it, press ••• first.",
    "Choose “Add to Home Screen”. You may need to scroll down.",
    "If there is a switch called “Open as Web App”, leave it on. Then press Add.",
  ],
  mac: ["In the menu bar at the top of the screen, open File.", "Choose “Add to Dock”, then press Add."],
};

/** Offers to install, at the end of Today. Never in the installed app, or where the browser can't. */
export function InstallCard() {
  const way = useInstallWay();
  const [dismissed, setDismissed] = useInstallDismissed();
  const [openedFrom, setOpenedFrom] = useState<Element | null>(null);
  const showToast = useToast();
  if (!way || dismissed) return null;

  return (
    <div className="mt-4 lg:mt-5">
      <Card title="Install the planner">
        <p className="text-muted">It gets its own icon and window on this device.</p>
        <div className="mt-3 flex flex-wrap gap-2 pb-2">
          <Button look="primary" onClick={(event) => (way === "prompt" ? askToInstall() : setOpenedFrom(event.currentTarget))}>
            {way === "prompt" ? "Install" : "Show me how"}
          </Button>
          <Button
            onClick={() => {
              setDismissed(true);
              showToast("You can still install it from your browser’s menu.");
            }}
          >
            Not now
          </Button>
        </div>
      </Card>
      {openedFrom && way !== "prompt" && (
        <Dialog label="Install the planner" from={openedFrom} onClose={() => setOpenedFrom(null)} onClickOutside={() => setOpenedFrom(null)}>
          <div className="grid gap-section">
            <h2 className="text-lg font-semibold">Install the planner</h2>
            <ol className="grid list-decimal gap-3 pl-5">
              {STEPS[way].map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <p className="text-sm text-muted">The app asks you to sign in once more. Save what you’re writing first, because unsaved text stays in this browser.</p>
            <Button className="justify-self-start" onClick={() => setOpenedFrom(null)}>
              Close
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

/** Starts the script that explains a missing connection. Not in development, where it would stay behind on localhost. */
export function NoConnectionPage() {
  useEffect(() => {
    if (process.env.NODE_ENV === "production") navigator.serviceWorker?.register("/sw.js").catch(() => {});
  }, []);
  return null;
}
