import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { itemKey } from "../../lib/calendar";
import { dashboards, eventDates, events, notes, tasks, type HeldChange, type OldHeldChange } from "../db/schema";
import { inOrder } from "../db/in-order";
import type { Database } from "../db/types";
import { fromMarkdownText } from "../page/markdown";
import { accessibleTo } from "./access";
import type { Origin, Tx } from "./activity";
import {
  createEvent,
  deleteEvent,
  eventStore,
  getEvent,
  updateEvent,
  type EventChanges,
  type EventResult,
  type NewEvent,
  type PlannerEvent,
  type Which,
} from "./events";
import {
  createNote,
  deleteNote,
  getNote,
  noteStore,
  updateNote,
  type NewNote,
  type Note,
  type NoteChanges,
  type NoteResult,
} from "./notes";
import { lockPlaces } from "./places";
import { findOrCreateTag } from "./tags";
import {
  createTask,
  deleteTask,
  getTask,
  lockTasks,
  setTaskCompleted,
  updateTask,
  type NewTask,
  type Result,
  type Task,
  type TaskChanges,
  type ToggleResult,
} from "./tasks";
import type { Viewer } from "./viewer";

// A change worked out for Claude: made straight away, or held until a button is pressed.
// Both go through applyChange, so approving something can't follow different rules.

export type { HeldChange } from "../db/schema";
export type ItemType = HeldChange["type"];
export type Item = Task | PlannerEvent | Note;

/**
 * `before` is the version it had, or null for a new item. It equals the new version if nothing
 * changed. `next` is when a finished task that repeats is due again.
 */
type Applied =
  | { ok: true; item: Item; before: number | null; next?: string }
  | { ok: false; reason: string; latest?: Item; count?: number };

/** Changes saved before pages had blocks hold the whole page as text. */
function withBlocks({ notes, ...values }: Record<string, unknown>): Record<string, unknown> {
  const text = notes ?? values.page;
  return typeof text === "string" ? { ...values, page: fromMarkdownText(text) } : values;
}

/** Changes can wait for a day, so ones saved by older versions still have to work. */
export function readHeld(saved: HeldChange | OldHeldChange): HeldChange {
  const change = withType(saved);
  if (change.action === "create") return { ...change, input: withBlocks(change.input) };
  return change.action === "update" ? { ...change, changes: withBlocks(change.changes) } : change;
}

/** Changes saved before events had no type and called the ID `taskId`. */
function withType(change: HeldChange | OldHeldChange): HeldChange {
  if ("type" in change) return change;
  if (change.action === "create") return { type: "task", ...change };
  const { taskId, ...rest } = change;
  return { type: "task", id: taskId, ...rest };
}

function toApplied(result: Result | ToggleResult | EventResult | NoteResult): Applied {
  if (!result.ok) return result;
  const item = "task" in result ? result.task : "event" in result ? result.event : result.note;
  if ("changed" in result && !result.changed) return { ok: true, item, before: item.version };
  return { ok: true, item, before: item.version - 1, ...("next" in result && { next: result.next }) };
}

type Values = Record<string, unknown>;
type Target = { id: string; version: number; dates?: Which };
type AnyResult = Promise<Result | EventResult | NoteResult>;
type Kind = {
  create: (db: Database, viewer: Viewer, input: Values, origin: Origin) => AnyResult;
  get: (db: Database, viewer: Viewer, id: string, date?: string) => AnyResult;
  update: (db: Database, viewer: Viewer, target: Target, changes: Values, origin: Origin) => AnyResult;
  remove: (db: Database, viewer: Viewer, id: string, origin: Origin, dates?: Which) => AnyResult;
};

/** The same functions as the screens use, for each type of item. They check every value again. */
const KINDS: Record<ItemType, Kind> = {
  task: {
    create: (db, viewer, input, origin) => createTask(db, viewer, input as NewTask, origin),
    get: (db, viewer, id) => getTask(db, viewer, id),
    update: (db, viewer, { id, version }, changes, origin) => updateTask(db, viewer, id, version, changes as TaskChanges, origin),
    remove: (db, viewer, id, origin) => deleteTask(db, viewer, id, origin),
  },
  event: {
    create: (db, viewer, input, origin) => createEvent(db, viewer, input as NewEvent, origin),
    get: getEvent,
    update: (db, viewer, { id, version, dates }, changes, origin) =>
      updateEvent(db, viewer, id, version, changes as EventChanges, origin, dates),
    remove: deleteEvent,
  },
  note: {
    create: (db, viewer, input, origin) => createNote(db, viewer, input as NewNote, origin),
    get: (db, viewer, id) => getNote(db, viewer, id),
    update: (db, viewer, { id, version }, changes, origin) => updateNote(db, viewer, id, version, changes as NoteChanges, origin),
    remove: (db, viewer, id, origin) => deleteNote(db, viewer, id, origin),
  },
};

/** An item says for itself which dates it stands for: one, or every date of an event that repeats. */
function datesOf(item: Item): Which | undefined {
  if (!("when" in item) || !item.repeats) return undefined;
  return item.date ? { scope: "one", date: item.date } : { scope: "all" };
}

/** Adds to the tags the item has now, so nobody else's edit is lost. */
async function addNewTags(tx: Database, viewer: Viewer, type: ItemType, item: Item, names: string[], origin: Origin) {
  const tagIds = [...item.tagIds];
  for (const name of names) {
    const result = await findOrCreateTag(tx, viewer, name);
    if (!result.ok) return result;
    if (!tagIds.includes(result.tag.id)) tagIds.push(result.tag.id);
  }
  if (tagIds.length === item.tagIds.length) return { ok: true as const, item, before: item.version };
  const target = { id: item.id, version: item.version, dates: datesOf(item) };
  return toApplied(await KINDS[type].update(tx, viewer, target, { tagIds }, origin));
}

/** The date, for a change to only one of them. */
export const oneDate = (change: HeldChange) =>
  "dates" in change && change.dates?.scope === "one" ? change.dates.date : undefined;

async function make(tx: Tx, viewer: Viewer, change: HeldChange, origin: Origin, today: unknown): Promise<Applied> {
  const { type } = change;
  switch (change.action) {
    case "create": {
      const made = toApplied(await KINDS[type].create(tx, viewer, change.input, origin));
      if (!made.ok) return made;
      const tagged = await addNewTags(tx, viewer, type, made.item, change.newTags ?? [], origin);
      return tagged.ok ? { ...tagged, before: null } : tagged;
    }
    case "update": {
      const made = toApplied(await KINDS[type].update(tx, viewer, change, change.changes, origin));
      if (!made.ok) return made;
      const tagged = await addNewTags(tx, viewer, type, made.item, change.newTags ?? [], origin);
      return tagged.ok ? { ...tagged, before: change.version } : tagged;
    }
    case "tag": {
      await lockHeld(tx, viewer, [change]);
      const found = toApplied(await KINDS[type].get(tx, viewer, change.id, oneDate(change)));
      if (!found.ok) return found;
      const tagged = await addNewTags(tx, viewer, type, found.item, change.newTags, origin);
      return tagged.ok ? { ...tagged, before: found.item.version } : tagged;
    }
    case "complete":
      // Only tasks can be completed, and the tools have no way to ask for it.
      if (type !== "task") return { ok: false, reason: "invalid" };
      return toApplied(await setTaskCompleted(tx, viewer, change.id, change.completed, origin, today));
    case "delete":
      return toApplied(await KINDS[type].remove(tx, viewer, change.id, origin, change.dates));
  }
}

/**
 * Makes one change, with the same checks as on screen. All of it or none: a refused change
 * leaves no new tag behind. A rehearsal takes it back, to learn whether it would be allowed.
 * `today` is the person's date, for finishing a task that repeats.
 */
export async function applyChange(
  db: Database,
  viewer: Viewer,
  change: HeldChange,
  origin: Origin,
  { rehearse = false, today }: { rehearse?: boolean; today?: unknown } = {},
): Promise<Applied> {
  let result: Applied | undefined;
  const takeBack = new Error("take back");
  try {
    await db.transaction(async (tx) => {
      result = await make(tx, viewer, change, origin, today);
      if (rehearse || !result.ok) throw takeBack;
    });
  } catch (error) {
    if (error !== takeBack) throw error;
  }
  return result!;
}

const idsOf = (changes: HeldChange[], type: ItemType) =>
  [...new Set(changes.flatMap((change) => (change.type === type && "id" in change ? [change.id] : [])))].sort();

/** Always tasks, events, then notes, as when undoing, so two people can't block each other. */
export async function lockHeld(tx: Tx, viewer: Viewer, changes: HeldChange[]) {
  await lockPlaces(tx, viewer);
  await lockTasks(tx, viewer, idsOf(changes, "task"));
  await eventStore.lockAll(tx, viewer, idsOf(changes, "event"));
  await noteStore.lockAll(tx, viewer, idsOf(changes, "note"));
}

/**
 * Titles as they are now, by ID, and by date for one that has its own title. Read through the
 * access filter, so an item hidden since then stays hidden.
 */
export async function titlesOf(
  db: Database,
  viewer: Viewer,
  changes: HeldChange[],
  others: { type: ItemType | "dashboard"; id: string }[] = [],
): Promise<Map<string, string>> {
  const idsFor = (type: ItemType | "dashboard") => [
    ...(type === "dashboard" ? [] : idsOf(changes, type)),
    ...others.flatMap((item) => (item.type === type ? [item.id] : [])),
  ];
  const read = async (table: typeof tasks | typeof events | typeof notes | typeof dashboards, ids: string[]) =>
    ids.length === 0
      ? []
      : db
          .select({ id: table.id, title: table.title })
          .from(table)
          .where(and(inArray(table.id, ids), accessibleTo(viewer, table)));
  const onDates = changes.filter(oneDate).flatMap((change) => ("id" in change ? [change.id] : []));
  const readDates = async () =>
    onDates.length === 0
      ? []
      : db
          .select({ id: events.id, date: eventDates.date, title: sql<string>`${eventDates.changes} ->> 'title'` })
          .from(eventDates)
          .innerJoin(events, eq(events.id, eventDates.eventId))
          .where(and(inArray(events.id, onDates), accessibleTo(viewer, events), sql`${eventDates.changes} ? 'title'`));
  const found = await inOrder([
    () => read(tasks, idsFor("task")),
    () => read(events, idsFor("event")),
    () => read(notes, idsFor("note")),
    () => read(dashboards, idsFor("dashboard")),
    readDates,
  ]);
  return new Map(found.flat().map((item) => [itemKey(item), item.title]));
}
