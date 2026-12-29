"use client";

import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";
import { localDate } from "./dates";
import { createIdleWatcher } from "./idle";
import type { TodayView } from "./today";

function subscribeToDate(onChange: () => void) {
  const timer = setInterval(onChange, 30_000);
  document.addEventListener("visibilitychange", onChange);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onChange);
  };
}

/** Today's date on this device, updated at midnight. Null on the server, which can't know it. */
export function useToday(): string | null {
  return useSyncExternalStore(subscribeToDate, () => localDate(new Date()), () => null);
}

const VIEW_KEY = "planner.today.view";
const viewListeners = new Set<() => void>();
let viewThisVisit: TodayView | undefined; // Still works if the browser blocks storage.

function readView(): TodayView {
  if (viewThisVisit) return viewThisVisit;
  try {
    return localStorage.getItem(VIEW_KEY) === "everyone" ? "everyone" : "mine";
  } catch {
    return "mine";
  }
}

function setView(view: TodayView) {
  viewThisVisit = view;
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {}
  viewListeners.forEach((notify) => notify());
}

/** Mine or Everyone, remembered on this device only. */
export function useTodayView() {
  const view = useSyncExternalStore(
    (notify) => {
      viewListeners.add(notify);
      return () => viewListeners.delete(notify);
    },
    readView,
    () => "mine" as const,
  );
  return [view, setView] as const;
}

const IDLE_AFTER = 5 * 60_000;
const ACTIVITY = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "focus"];

/** False after five minutes without activity. Calls `onResume` the moment someone returns. */
export function useInUse(onResume: () => void): boolean {
  const [idle, setIdle] = useState(false);
  const resume = useEffectEvent(onResume);

  useEffect(() => {
    const watcher = createIdleWatcher(IDLE_AFTER, (nowIdle) => {
      setIdle(nowIdle);
      if (!nowIdle) resume();
    });
    const onVisibility = () => {
      if (document.visibilityState === "visible") watcher.active();
    };
    const options = { capture: true, passive: true };
    for (const event of ACTIVITY) window.addEventListener(event, watcher.active, options);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      watcher.stop();
      for (const event of ACTIVITY) window.removeEventListener(event, watcher.active, options);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return !idle;
}
