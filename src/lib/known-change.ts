import type { Confirmation, EventChanges, NewEvent, NewNote, NewTask, NoteChanges, TaskChanges, Which } from "@/server/data";
import { REPEATS, type Repeats } from "./repeats";

// A page left open during an update can be sent cards made by newer code. It may only offer to
// approve what it can fully describe, so a card with anything unfamiliar in it isn't shown.
// TypeScript requires every field here: before adding one, word it in `describeHeld`.

type Held = Confirmation["changes"][number];
type KeysOf<T> = T extends unknown ? keyof T : never;
type Fields<T> = Record<KeysOf<T>, true>;
/** Claude can't choose a dashboard yet. When it can, word it and take this away. */
type NotYet<T> = Omit<Fields<T>, "dashboardId">;

const CHANGES: { [Action in Held["action"]]: Fields<Extract<Held, { action: Action }>> } = {
  create: { type: true, action: true, title: true, input: true, newTags: true },
  update: { type: true, action: true, title: true, id: true, version: true, changes: true, newTags: true, resets: true, dates: true, about: true },
  complete: { type: true, action: true, title: true, id: true, completed: true },
  delete: { type: true, action: true, title: true, id: true, dates: true, about: true },
  tag: { type: true, action: true, title: true, id: true, newTags: true, dates: true, about: true },
};

const TASK: NotYet<NewTask | TaskChanges> = {
  title: true,
  page: true,
  edits: true,
  dueDate: true,
  priority: true,
  assigneeId: true,
  visibility: true,
  tagIds: true,
};
const EVENT: NotYet<NewEvent | EventChanges> = {
  title: true,
  page: true,
  edits: true,
  location: true,
  person: true,
  visibility: true,
  tagIds: true,
  when: true,
  repeats: true,
};
const NOTE: Fields<NewNote | NoteChanges> = { title: true, page: true, edits: true, visibility: true, tagIds: true };
const REPEATING: Fields<Repeats> = { every: true, until: true };
const DATES: Fields<Which> = { scope: true, date: true, reset: true };
const WHEN: Fields<NewEvent["when"]> = {
  allDay: true,
  start: true,
  end: true,
  timeZone: true,
  startDate: true,
  endDate: true,
};
const VALUES: Record<Held["type"], Record<string, true>> = { task: TASK, event: EVENT, note: NOTE };

const onlyHas = (value: unknown, fields: Record<string, true> | undefined) =>
  typeof value === "object" &&
  value !== null &&
  fields !== undefined &&
  Object.keys(value).every((name) => Object.hasOwn(fields, name));

const isKnownRepeat = (value: unknown) =>
  value === undefined || value === null || (onlyHas(value, REPEATING) && REPEATS.includes((value as Repeats).every));

/** Whether this page can say which dates of a repeating event it is for. */
const hasKnownDates = (change: Held) =>
  !("dates" in change) ||
  change.dates === undefined ||
  (onlyHas(change.dates, DATES) && ["one", "all"].includes(change.dates.scope) && isKnownRepeat(change.about?.repeats));

/** Whether this page knows every part of a change, and so can say exactly what approving it does. */
export function isKnownChange(change: Held): boolean {
  if (!Object.hasOwn(VALUES, change.type) || !Object.hasOwn(CHANGES, change.action)) return false;
  if (!onlyHas(change, CHANGES[change.action])) return false;
  if (!hasKnownDates(change)) return false;
  if (change.action !== "create" && change.action !== "update") return true;
  const values: Record<string, unknown> = change.action === "create" ? change.input : change.changes;
  return onlyHas(values, VALUES[change.type]) && isKnownRepeat(values.repeats) && (values.when === undefined || onlyHas(values.when, WHEN));
}
