import { useSyncExternalStore } from "react";
import { itemKey } from "./calendar";

type Item = { id: string; date?: string | null };

const FOLD = 600; // A little longer than the row takes to fold. See foldAway in grow.ts.
const AFTER = 1000;

const going = new Map<string, { finish: () => void; timer: ReturnType<typeof setTimeout> }>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());

function forget(key: string) {
  clearTimeout(going.get(key)?.timer);
  going.delete(key);
  tell();
}

/**
 * Something was deleted. It stays in its lists until its row has folded away, and `remove` then takes
 * it out of them. `wait` is the longest that may take, for when no row shows it.
 */
export function letGo(item: Item, remove: () => void, wait = FOLD) {
  const key = itemKey(item);
  forget(key);
  const finish = () => {
    clearTimeout(going.get(key)?.timer);
    remove();
    // Still marked for a moment, or its row could show once more before the list is drawn without it.
    going.set(key, { finish: () => {}, timer: setTimeout(() => forget(key), AFTER) });
  };
  going.set(key, { finish, timer: setTimeout(finish, wait) });
  tell();
}

/** Its row has folded away. */
export const folded = ({ id, date }: Item) => {
  for (const key of new Set([id, itemKey({ id, date })])) going.get(key)?.finish();
};

/** Undo was pressed, so it stays, whether or not it had already left. */
export const stay = (item: Item) => forget(itemKey(item));

/** Without a date, every date of a repeating event is going. */
export const isGoing = ({ id, date }: Item) => going.has(id) || going.has(itemKey({ id, date }));

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const useGoing = (item: Item) => useSyncExternalStore(subscribe, () => isGoing(item), () => false);
