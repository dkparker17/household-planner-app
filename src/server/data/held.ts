import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { itemKey } from "../../lib/calendar";
import { eventDates, events, tasks, type HeldChange, type OldHeldChange } from "../db/schema";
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
export type Item = Task | PlannerEvent;

/** `before` is the version it had, or null for a new item. It equals the new version if nothing changed. */
type Applied =
  | { ok: true; item: Item; before: number | null }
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

function toApplied(result: Result | ToggleResult | EventResult): Applied {
  if (!result.ok) return result;
  const item = "task" in result ? result.task : result.event;
  if ("changed" in result && !result.changed) return { ok: true, item, before: item.version };
  return { ok: true, item, before: item.version - 1 };
}

const update = async (
  db: Database,
  viewer: Viewer,
  { type, id, version, dates }: { type: ItemType; id: string; version: number; dates?: Which },
  changes: Record<string, unknown>,
  origin: Origin,
) =>
  toApplied(
    type === "task"
      ? await updateTask(db, viewer, id, version, changes as TaskChanges, origin)
      : await updateEvent(db, viewer, id, version, changes as EventChanges, origin, dates),
  );

/** An item says for itself which dates it stands for: one, or every date of an event that repeats. */
function datesOf(item: Item): Which | undefined {
  if (!("repeats" in item) || !item.repeats) return undefined;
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
  return update(tx, viewer, { type, id: item.id, version: item.version, dates: datesOf(item) }, { tagIds }, origin);
}

/** The date, for a change to only one of them. */
export const oneDate = (change: HeldChange) =>
  "dates" in change && change.dates?.scope === "one" ? change.dates.date : undefined;

async function make(tx: Tx, viewer: Viewer, change: HeldChange, origin: Origin): Promise<Applied> {
  const { type } = change;
  switch (change.action) {
    case "create": {
      const made = toApplied(
        type === "task"
          ? await createTask(tx, viewer, change.input as NewTask, origin)
          : await createEvent(tx, viewer, change.input as NewEvent, origin),
      );
      if (!made.ok) return made;
      const tagged = await addNewTags(tx, viewer, type, made.item, change.newTags ?? [], origin);
      return tagged.ok ? { ...tagged, before: null } : tagged;
    }
    case "update": {
      const made = await update(tx, viewer, change, change.changes, origin);
      if (!made.ok) return made;
      const tagged = await addNewTags(tx, viewer, type, made.item, change.newTags ?? [], origin);
      return tagged.ok ? { ...tagged, before: change.version } : tagged;
    }
    case "tag": {
      await lockHeld(tx, viewer, [change]);
      const found = type === "task" ? await getTask(tx, viewer, change.id) : await getEvent(tx, viewer, change.id, oneDate(change));
      if (!found.ok) return found;
      const item = "task" in found ? found.task : found.event;
      const tagged = await addNewTags(tx, viewer, type, item, change.newTags, origin);
      return tagged.ok ? { ...tagged, before: item.version } : tagged;
    }
    case "complete":
      // Events can't be completed, and the tools have no way to ask for it.
      if (type !== "task") return { ok: false, reason: "invalid" };
      return toApplied(await setTaskCompleted(tx, viewer, change.id, change.completed, origin));
    case "delete":
      return toApplied(
        type === "task"
          ? await deleteTask(tx, viewer, change.id, origin)
          : await deleteEvent(tx, viewer, change.id, origin, change.dates),
      );
  }
}

/**
 * Makes one change, with the same checks as on screen. All of it or none: a refused change
 * leaves no new tag behind. A rehearsal takes it back, to learn whether it would be allowed.
 */
export async function applyChange(
  db: Database,
  viewer: Viewer,
  change: HeldChange,
  origin: Origin,
  { rehearse = false } = {},
): Promise<Applied> {
  let result: Applied | undefined;
  const takeBack = new Error("take back");
  try {
    await db.transaction(async (tx) => {
      result = await make(tx, viewer, change, origin);
      if (rehearse || !result.ok) throw takeBack;
    });
  } catch (error) {
    if (error !== takeBack) throw error;
  }
  return result!;
}

const idsOf = (changes: HeldChange[], type: ItemType) =>
  [...new Set(changes.flatMap((change) => (change.type === type && "id" in change ? [change.id] : [])))].sort();

/** Tasks before events, as when undoing, so two people can't block each other. */
export async function lockHeld(tx: Tx, viewer: Viewer, changes: HeldChange[]) {
  await lockTasks(tx, viewer, idsOf(changes, "task"));
  await eventStore.lockAll(tx, viewer, idsOf(changes, "event"));
}

/**
 * Titles as they are now, by ID, and by date for one that has its own title. Read through the
 * access filter, so an item hidden since then stays hidden.
 */
export async function titlesOf(db: Database, viewer: Viewer, changes: HeldChange[]): Promise<Map<string, string>> {
  const read = async (table: typeof tasks | typeof events, ids: string[]) =>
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
  const found = await Promise.all([
    read(tasks, idsOf(changes, "task")),
    read(events, idsOf(changes, "event")),
    readDates(),
  ]);
  return new Map(found.flat().map((item) => [itemKey(item), item.title]));
}
