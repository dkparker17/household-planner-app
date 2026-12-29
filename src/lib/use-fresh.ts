import { useState } from "react";

type Versioned = { id: string; version: number };

/** IDs that are new or changed since the list was last drawn, whoever changed them. */
export function changedSince<T extends Versioned>(before: T[], now: T[]): string[] {
  const versions = new Map(before.map((item) => [item.id, item.version]));
  return now.filter((item) => versions.get(item.id) !== item.version).map((item) => item.id);
}

/** Which items to point out, and a way to say one has been seen. Nothing on the first load. */
export function useFresh<T extends Versioned>(items: T[]) {
  const [last, setLast] = useState({ items, fresh: [] as string[] });
  if (last.items !== items) {
    setLast({ items, fresh: [...new Set([...last.fresh, ...changedSince(last.items, items)])] });
  }
  const seen = (id: string) =>
    setLast((current) => ({ ...current, fresh: current.fresh.filter((other) => other !== id) }));
  return [last.fresh, seen] as const;
}
