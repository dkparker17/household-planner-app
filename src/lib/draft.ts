import type { Tag, Task } from "@/server/data";

const FIELDS = ["title", "notes", "dueDate", "priority", "assigneeId", "visibility", "tagIds"] as const;

/** The parts of a task a person can edit. */
export type Draft = Pick<Task, (typeof FIELDS)[number]>;

export function toDraft(task: Task): Draft {
  const { title, notes, dueDate, priority, assigneeId, visibility, tagIds } = task;
  return { title, notes, dueDate, priority, assigneeId, visibility, tagIds };
}

/** Tags are a set, so the order they were chosen in is not a change. */
function same(a: Draft[keyof Draft], b: Draft[keyof Draft]): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((id) => b.includes(id));
  return a === b;
}

/** Only the fields that differ, so saving never sends something the person didn't touch. */
export function changedFields(from: Draft, to: Draft): Partial<Draft> {
  return Object.fromEntries(
    FIELDS.filter((field) => !same(from[field], to[field])).map((field) => [field, to[field]]),
  );
}

/**
 * After a conflict: the person's edits that the latest version doesn't already have.
 * `kept` holds edits still waiting from an earlier conflict; newer typing wins.
 */
export function unsavedEdits(
  base: Draft,
  draft: Draft,
  latest: Draft,
  kept: Partial<Draft> = {},
): Partial<Draft> {
  return changedFields(latest, { ...latest, ...kept, ...changedFields(base, draft) });
}

/** Leaves out tags someone has deleted since, so an open form can still be saved. */
export const knownTags = (tagIds: string[], tags: Tag[]) =>
  tagIds.filter((id) => tags.some((tag) => tag.id === id));
