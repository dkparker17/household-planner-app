import type { Confirmation, NewEvent, NewTask } from "@/server/data";

// A page left open during an update can be sent cards made by newer code. It may only offer to
// approve what it can fully describe, so a card with anything unfamiliar in it isn't shown.
// TypeScript requires every field here: before adding one, word it in `describeHeld`.

type Held = Confirmation["changes"][number];
type KeysOf<T> = T extends unknown ? keyof T : never;
type Fields<T> = Record<KeysOf<T>, true>;

const CHANGES: { [Action in Held["action"]]: Fields<Extract<Held, { action: Action }>> } = {
  create: { type: true, action: true, title: true, input: true, newTags: true },
  update: { type: true, action: true, title: true, id: true, version: true, changes: true, newTags: true },
  complete: { type: true, action: true, title: true, id: true, completed: true },
  delete: { type: true, action: true, title: true, id: true },
  tag: { type: true, action: true, title: true, id: true, newTags: true },
};

const TASK: Fields<NewTask> = {
  title: true,
  notes: true,
  dueDate: true,
  priority: true,
  assigneeId: true,
  visibility: true,
  tagIds: true,
};
// No tool sends `repeats` yet. Add it here once `describeHeld` can word it.
const EVENT: Fields<Omit<NewEvent, "repeats">> = {
  title: true,
  page: true,
  location: true,
  person: true,
  visibility: true,
  tagIds: true,
  when: true,
};
const WHEN: Fields<NewEvent["when"]> = {
  allDay: true,
  start: true,
  end: true,
  timeZone: true,
  startDate: true,
  endDate: true,
};
const VALUES: Record<Held["type"], Record<string, true>> = { task: TASK, event: EVENT };

const onlyHas = (value: unknown, fields: Record<string, true> | undefined) =>
  typeof value === "object" &&
  value !== null &&
  fields !== undefined &&
  Object.keys(value).every((name) => Object.hasOwn(fields, name));

/** Whether this page knows every part of a change, and so can say exactly what approving it does. */
export function isKnownChange(change: Held): boolean {
  if (!Object.hasOwn(VALUES, change.type) || !Object.hasOwn(CHANGES, change.action)) return false;
  if (!onlyHas(change, CHANGES[change.action])) return false;
  if (change.action !== "create" && change.action !== "update") return true;
  const values: Record<string, unknown> = change.action === "create" ? change.input : change.changes;
  return onlyHas(values, VALUES[change.type]) && (values.when === undefined || onlyHas(values.when, WHEN));
}
