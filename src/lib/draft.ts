import type { Task } from "@/server/data";

const FIELDS = ["title", "notes", "dueDate", "priority", "assigneeId", "visibility"] as const;

/** The parts of a task a person can edit. */
export type Draft = Pick<Task, (typeof FIELDS)[number]>;

export function toDraft(task: Task): Draft {
  const { title, notes, dueDate, priority, assigneeId, visibility } = task;
  return { title, notes, dueDate, priority, assigneeId, visibility };
}

/** Only the fields that differ, so saving never sends something the person didn't touch. */
export function changedFields(from: Draft, to: Draft): Partial<Draft> {
  return Object.fromEntries(
    FIELDS.filter((field) => from[field] !== to[field]).map((field) => [field, to[field]]),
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
