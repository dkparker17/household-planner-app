"use client";

import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";
import type { CalendarView, Filter } from "./calendar";
import { localDate } from "./dates";
import { useDemo } from "./demo";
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

/** The hour on this device, for the greeting. Looked at again when the page draws, so it needs no clock of its own. */
export function useHour(): number | null {
  return useSyncExternalStore(subscribeToDate, () => new Date().getHours(), () => null);
}

/** A choice kept on this device only. `read` turns saved text into a value, whatever it says. */
function remembered<T>(key: string, read: (saved: string | null) => T, write: (value: T) => string) {
  const listeners = new Set<() => void>();
  const fallback = read(null);
  let current: { value: T } | undefined; // Still works if the browser blocks storage.

  function get(): T {
    if (!current) {
      try {
        current = { value: read(localStorage.getItem(key)) };
      } catch {
        current = { value: fallback };
      }
    }
    return current.value;
  }
  function set(value: T) {
    current = { value };
    try {
      localStorage.setItem(key, write(value));
    } catch {}
    listeners.forEach((notify) => notify());
  }
  function subscribe(notify: () => void) {
    listeners.add(notify);
    return () => listeners.delete(notify);
  }
  return function useRemembered() {
    return [useSyncExternalStore(subscribe, get, () => fallback), set] as const;
  };
}

/** Mine or Everyone. */
export const useTodayView = remembered<TodayView>(
  "planner.today.view",
  (saved) => (saved === "everyone" ? "everyone" : "mine"),
  String,
);

export const useCalendarView = remembered<CalendarView>(
  "planner.calendar.view",
  (saved) => (saved === "week" ? "week" : "month"),
  String,
);

function readFilter(saved: string | null): Filter {
  try {
    const { person, tagIds } = JSON.parse(saved ?? "{}");
    return {
      person: typeof person === "string" ? person : null,
      tagIds: Array.isArray(tagIds) ? tagIds.filter((id) => typeof id === "string") : [],
    };
  } catch {
    return { person: null, tagIds: [] };
  }
}
export const useCalendarFilter = remembered<Filter>("planner.calendar.filter", readFilter, JSON.stringify);

/** Whether someone said "Not now" to installing on this device. */
export const useInstallDismissed = remembered<boolean>("planner.install.dismissed", (saved) => saved === "true", String);

const IDLE_AFTER = 5 * 60_000;
const ACTIVITY = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "focus"];

/**
 * Whether to keep asking for changes: false after five minutes without activity. Always false in the demo, where
 * nobody else changes anything, and tabs left open would use up what the free plan allows. Calls `onResume` the moment someone returns.
 */
export function useInUse(onResume: () => void): boolean {
  const demo = useDemo();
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

  return !idle && !demo;
}
