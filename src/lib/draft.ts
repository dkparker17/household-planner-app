import type { Tag, Task } from "@/server/data";

/** The parts of a task a person can edit. */
export type Draft = Pick<Task, "title" | "page" | "dueDate" | "dueTime" | "priority" | "assigneeId" | "visibility" | "tagIds" | "dashboardId" | "repeats">;

export function toDraft(task: Task): Draft {
  const { title, page, dueDate, dueTime, priority, assigneeId, visibility, tagIds, dashboardId, repeats } = task;
  return { title, page, dueDate, dueTime, priority, assigneeId, visibility, tagIds, dashboardId, repeats };
}

const isId = (value: unknown) => typeof value === "string";

/** Whether two values mean the same. The order of an object's keys doesn't count: the database changes it. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    // Tags are a set, so the order they were chosen in is not a change.
    return a.every(isId) ? a.every((id) => b.includes(id)) : a.every((value, i) => same(value, b[i]));
  }
  const [one, two] = [a, b] as Record<string, unknown>[];
  return [...new Set([...Object.keys(one), ...Object.keys(two)])].every((key) => same(one[key], two[key]));
}

/** Only the fields that differ, so saving never sends something the person didn't touch. */
export function changedFields<D extends object>(from: D, to: D): Partial<D> {
  const changed = (Object.keys(from) as (keyof D)[]).filter((field) => !same(from[field], to[field]));
  return Object.fromEntries(changed.map((field) => [field, to[field]])) as Partial<D>;
}

/**
 * After a conflict: the person's edits that the latest version doesn't already have.
 * `kept` holds edits still waiting from an earlier conflict; newer typing wins.
 */
export function unsavedEdits<D extends object>(base: D, draft: D, latest: D, kept: Partial<D> = {}): Partial<D> {
  return changedFields(latest, { ...latest, ...kept, ...changedFields(base, draft) });
}

/**
 * What stays in a form that is still open after saving. `sent` is what was saved. A field typed in
 * since keeps the newer text. Values that mean the same stay the same object, so the editor doesn't
 * start again and lose the cursor.
 */
export function afterSaving<D extends object>(draft: D, sent: Partial<D>, saved: D): D {
  const settled = (Object.keys(sent) as (keyof D)[]).filter(
    (field) => same(draft[field], sent[field]) && !same(draft[field], saved[field]),
  );
  return { ...draft, ...Object.fromEntries(settled.map((field) => [field, saved[field]])) };
}

/** Leaves out tags someone has deleted since, so an open form can still be saved. */
export const knownTags = (tagIds: string[], tags: Tag[]) =>
  tagIds.filter((id) => tags.some((tag) => tag.id === id));

/** Empties part of a form once it is saved, unless the person has already started on the next one. */
export const unlessChanged =
  <Value>(sent: Value, empty: Value) =>
  (current: Value): Value =>
    current === sent ? empty : current;
