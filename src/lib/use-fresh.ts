import { useState } from "react";
import { itemKey } from "./calendar";
import { changedFields } from "./draft";

type Versioned = { id: string; version: number; date?: string | null };

/** Dates of a repeating event share one version, so only what a list shows can say which of them changed. */
const looksChanged = <T extends Versioned>(before: T, now: T) =>
  !now.date || Object.keys(changedFields({ ...before, version: 0 }, { ...now, version: 0 })).length > 0;

/** Keys of items that are new or changed since the list was last drawn, whoever changed them. */
export function changedSince<T extends Versioned>(before: T[], now: T[]): string[] {
  const known = new Map(before.map((item) => [itemKey(item), item]));
  return now
    .filter((item) => {
      const last = known.get(itemKey(item));
      return !last || (last.version !== item.version && looksChanged(last, item));
    })
    .map(itemKey);
}

/**
 * Which items to point out, and a way to say one has been seen. Nothing on the first load,
 * or when `scope` changes, such as another month: those items aren't new, only newly shown.
 */
export function useFresh<T extends Versioned>(items: T[], scope = "") {
  const [last, setLast] = useState({ items, scope, fresh: [] as string[] });
  if (last.scope !== scope) {
    setLast({ items, scope, fresh: [] });
  } else if (last.items !== items) {
    setLast({ items, scope, fresh: [...new Set([...last.fresh, ...changedSince(last.items, items)])] });
  }
  const seen = (key: string) =>
    setLast((current) => ({ ...current, fresh: current.fresh.filter((other) => other !== key) }));
  return [last.fresh, seen] as const;
}
