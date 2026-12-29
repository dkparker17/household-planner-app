import type { Tag, Task } from "@/server/data";

/** The parts of a task a person can edit. */
export type Draft = Pick<Task, "title" | "notes" | "dueDate" | "priority" | "assigneeId" | "visibility" | "tagIds">;

export function toDraft(task: Task): Draft {
  const { title, notes, dueDate, priority, assigneeId, visibility, tagIds } = task;
  return { title, notes, dueDate, priority, assigneeId, visibility, tagIds };
}

/** Tags are a set, so the order they were chosen in is not a change. */
function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((id) => b.includes(id));
  return a === b || JSON.stringify(a) === JSON.stringify(b);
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

/** Leaves out tags someone has deleted since, so an open form can still be saved. */
export const knownTags = (tagIds: string[], tags: Tag[]) =>
  tagIds.filter((id) => tags.some((tag) => tag.id === id));
