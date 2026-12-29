import { useState } from "react";

type Versioned = { id: string; version: number };

/** IDs that are new or changed since the list was last drawn, whoever changed them. */
export function changedSince<T extends Versioned>(before: T[], now: T[]): string[] {
  const versions = new Map(before.map((item) => [item.id, item.version]));
  return now.filter((item) => versions.get(item.id) !== item.version).map((item) => item.id);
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
  const seen = (id: string) =>
    setLast((current) => ({ ...current, fresh: current.fresh.filter((other) => other !== id) }));
  return [last.fresh, seen] as const;
}
