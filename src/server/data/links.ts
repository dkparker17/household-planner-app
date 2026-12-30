import "server-only";
import { and, asc, desc, eq, getTableColumns, gt, inArray, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { DashboardIcon } from "../../lib/dashboard-icons";
import type { Repeats } from "../../lib/repeats";
import { activityLog, dashboards, events, LINKABLE, links, notes, tasks } from "../db/schema";
import { inOrder } from "../db/in-order";
import type { Database } from "../db/types";
import { accessibleTo } from "./access";
import { FROM_USER, record, type Origin, type Tx } from "./activity";
import { toRepeats, toWhen, type EventWhen } from "./events";
import { isUntouched, sinceUndo } from "./items";
import { bothEndsAccessibleTo, ends, joinEnd } from "./link-ends";
import type { Viewer } from "./viewer";

// Links join any two items. They grant no access: a link shows only to someone who may see
// both ends, and nothing says that a hidden one exists.

export type ItemRef = { type: (typeof LINKABLE)[number]; id: string };
type LinkRow = typeof links.$inferSelect;

/** What a list of links shows about the item at the other end. */
export type LinkedItem = { id: string; title: string; visibility: "private" | "shared" } & (
  | { type: "task"; dueDate: string | null; dueTime: string | null; completed: boolean }
  /** A repeating event is linked as a whole, so `when` is its first date. */
  | { type: "event"; when: EventWhen; repeats: Repeats | null }
  | { type: "note" }
  | { type: "dashboard"; icon: DashboardIcon }
);
export type LinkRefusal = { ok: false; reason: "invalid" | "not_found" };
/** `changed` is false when it was already that way, and so there is nothing to undo. */
export type LinkResult = { ok: true; changed: boolean } | LinkRefusal;

const itemRef = z.strictObject({ type: z.enum(LINKABLE), id: z.uuid().toLowerCase() });
const searchText = z
  .string()
  .trim()
  .max(200)
  .refine((s) => !s.includes("\0"));

const TABLES = { task: tasks, event: events, note: notes, dashboard: dashboards };
type Table = (typeof TABLES)[keyof typeof TABLES];
const taskFields = { id: tasks.id, title: tasks.title, visibility: tasks.visibility, dueDate: tasks.dueDate, dueTime: tasks.dueTime, completedAt: tasks.completedAt };

const fromTask = ({ completedAt, ...task }: Pick<typeof tasks.$inferSelect, keyof typeof taskFields>): LinkedItem => ({
  type: "task",
  ...task,
  completed: completedAt !== null,
});
const { page: _page, blocks: _blocks, blocksText: _text, ...eventFields } = getTableColumns(events);
const fromEvent = (event: Omit<typeof events.$inferSelect, "page" | "blocks" | "blocksText">): LinkedItem => ({
  type: "event",
  id: event.id,
  title: event.title,
  visibility: event.visibility,
  when: toWhen(event),
  repeats: toRepeats(event),
});
const noteFields = { id: notes.id, title: notes.title, visibility: notes.visibility };
const fromNote = (note: Pick<typeof notes.$inferSelect, keyof typeof noteFields>): LinkedItem => ({ type: "note", ...note });
const dashboardFields = { id: dashboards.id, title: dashboards.title, visibility: dashboards.visibility, icon: dashboards.icon };
const fromDashboard = (dashboard: Pick<typeof dashboards.$inferSelect, keyof typeof dashboardFields>): LinkedItem => ({
  type: "dashboard",
  ...dashboard,
});

/** The IDs of what an item is linked to, before anyone's access is checked. Never send these out. */
async function otherEnds(db: Database, viewer: Viewer, { id }: ItemRef): Promise<string[]> {
  const rows = await db
    .select({ aId: links.aId, bId: links.bId })
    .from(links)
    .where(
      and(
        eq(links.householdId, viewer.householdId),
        isNull(links.removedAt),
        or(eq(links.aId, id), eq(links.bId, id)),
      ),
    )
    .orderBy(asc(links.createdAt), asc(links.id));
  return rows.map((row) => (row.aId === id ? row.bId : row.aId));
}

async function canSee(db: Database, viewer: Viewer, { type, id }: ItemRef): Promise<boolean> {
  const table = TABLES[type];
  const found = await db
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.id, id), accessibleTo(viewer, table), isNull(table.deletedAt)));
  return found.length > 0;
}

/** What an item is linked to, oldest link first. Leaves out deleted items, and ones the viewer can't see. */
export async function listLinks(
  db: Database,
  viewer: Viewer,
  item: ItemRef,
): Promise<{ ok: true; links: LinkedItem[] } | LinkRefusal> {
  const parsed = itemRef.safeParse(item);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  if (!(await canSee(db, viewer, parsed.data))) return { ok: false, reason: "not_found" };
  return { ok: true, links: await showItems(db, viewer, await otherEnds(db, viewer, parsed.data)) };
}

/** What a list shows of these items, in the same order. Leaves out deleted ones, and ones the viewer can't see. */
export async function showItems(db: Database, viewer: Viewer, ids: string[]): Promise<LinkedItem[]> {
  if (ids.length === 0) return [];
  const visible = (table: Table) =>
    and(inArray(table.id, ids), accessibleTo(viewer, table), isNull(table.deletedAt));
  const [foundTasks, foundEvents, foundNotes, foundDashboards] = await inOrder([
    () => db.select(taskFields).from(tasks).where(visible(tasks)),
    () => db.select(eventFields).from(events).where(visible(events)),
    () => db.select(noteFields).from(notes).where(visible(notes)),
    () => db.select(dashboardFields).from(dashboards).where(visible(dashboards)),
  ]);
  const found = [
    ...foundTasks.map(fromTask),
    ...foundEvents.map(fromEvent),
    ...foundNotes.map(fromNote),
    ...foundDashboards.map(fromDashboard),
  ];
  return found.sort((one, two) => ids.indexOf(one.id) - ids.indexOf(two.id));
}

/** Items that could still be linked to this one: open tasks first, events closest to now, and the latest notes and dashboards. */
export async function findToLink(
  db: Database,
  viewer: Viewer,
  item: ItemRef,
  text: string,
  limit = 6,
): Promise<{ ok: true; items: LinkedItem[] } | LinkRefusal> {
  const parsed = itemRef.safeParse(item);
  const wanted = searchText.safeParse(text);
  if (!parsed.success || !wanted.success) return { ok: false, reason: "invalid" };
  if (!(await canSee(db, viewer, parsed.data))) return { ok: false, reason: "not_found" };
  const leaveOut = [parsed.data.id, ...(await otherEnds(db, viewer, parsed.data))];
  const suits = (table: Table) =>
    and(
      accessibleTo(viewer, table),
      isNull(table.deletedAt),
      notInArray(table.id, leaveOut),
      sql`strpos(lower(${table.title}), lower(${wanted.data}::text)) > 0`,
    );
  const [foundTasks, foundEvents, foundNotes, foundDashboards] = await inOrder([
    () => db
      .select(taskFields)
      .from(tasks)
      .where(suits(tasks))
      .orderBy(sql`${tasks.completedAt} is not null, ${tasks.updatedAt} desc, ${tasks.id}`)
      .limit(limit),
    () => db
      .select(eventFields)
      .from(events)
      .where(suits(events))
      .orderBy(
        sql`abs(extract(epoch from coalesce(${events.startsAt}, ${events.startDate}::timestamp at time zone 'UTC') - now())), ${events.id}`,
      )
      .limit(limit),
    () => db.select(noteFields).from(notes).where(suits(notes)).orderBy(desc(notes.updatedAt), asc(notes.id)).limit(limit),
    () => db
      .select(dashboardFields)
      .from(dashboards)
      .where(suits(dashboards))
      .orderBy(desc(dashboards.updatedAt), asc(dashboards.id))
      .limit(limit),
  ]);
  const items = [
    ...foundTasks.map(fromTask),
    ...foundEvents.map(fromEvent),
    ...foundNotes.map(fromNote),
    ...foundDashboards.map(fromDashboard),
  ];
  return { ok: true, items };
}

/** Private if either end is, because the entry names both. Only that item's owner could have made the change. */
const visibilityOf = (items: { visibility: "private" | "shared" | null }[]) =>
  items.some((item) => item.visibility === "private") ? "private" : "shared";

type Change = { action: "create" | "delete" | "undo"; visibility: "private" | "shared"; was: boolean; is: boolean };

const log = (tx: Tx, viewer: Viewer, origin: Origin, link: LinkRow, { action, visibility, was, is }: Change) =>
  record(tx, viewer, origin, {
    action,
    itemType: "link",
    itemId: link.id,
    itemOwnerId: viewer.userId,
    visibility,
    version: link.version,
    before: { linked: was },
    after: { linked: is },
  });

async function change(tx: Tx, link: LinkRow, linked: boolean): Promise<LinkRow> {
  const [saved] = await tx
    .update(links)
    .set({ removedAt: linked ? null : new Date(), version: link.version + 1 })
    .where(eq(links.id, link.id)) // Already checked and locked.
    .returning();
  return saved;
}

/** Links two items, or unlinks them. The order doesn't matter. The viewer must be able to see both. */
export async function setLinked(
  db: Database,
  viewer: Viewer,
  one: ItemRef,
  other: ItemRef,
  linked: boolean,
  origin: Origin = FROM_USER,
): Promise<LinkResult> {
  const parsed = z.strictObject({ one: itemRef, other: itemRef, linked: z.boolean() }).safeParse({ one, other, linked });
  if (!parsed.success || parsed.data.one.id === parsed.data.other.id) return { ok: false, reason: "invalid" };
  const [a, b] = [parsed.data.one, parsed.data.other].sort((x, y) => (x.id < y.id ? -1 : 1));

  return db.transaction(async (tx): Promise<LinkResult> => {
    // Held until the end, so neither item can be hidden or deleted halfway. Always tasks, events, notes, then dashboards.
    const found: { visibility: "private" | "shared" }[] = [];
    for (const type of LINKABLE) {
      const table = TABLES[type];
      const ids = [a, b].filter((end) => end.type === type).map((end) => end.id);
      if (ids.length === 0) continue;
      const rows = await tx
        .select({ visibility: table.visibility })
        .from(table)
        .where(and(inArray(table.id, ids), accessibleTo(viewer, table), isNull(table.deletedAt)))
        .orderBy(asc(table.id))
        .for("key share");
      found.push(...rows);
    }
    if (found.length < 2) return { ok: false, reason: "not_found" };
    const visibility = visibilityOf(found);

    if (linked) {
      const [made] = await tx
        .insert(links)
        .values({ householdId: viewer.householdId, aType: a.type, aId: a.id, bType: b.type, bId: b.id })
        .onConflictDoNothing() // Linked before, or by the other person a moment ago.
        .returning();
      if (made) {
        await log(tx, viewer, origin, made, { action: "create", visibility, was: false, is: true });
        return { ok: true, changed: true };
      }
    }
    const [link] = await tx
      .select()
      .from(links)
      .where(and(eq(links.householdId, viewer.householdId), eq(links.aId, a.id), eq(links.bId, b.id)))
      .for("update");
    if (!link || (link.removedAt === null) === linked) return { ok: true, changed: false };
    const saved = await change(tx, link, linked);
    await log(tx, viewer, origin, saved, { action: linked ? "create" : "delete", visibility, was: !linked, is: linked });
    return { ok: true, changed: true };
  });
}

/**
 * Gives a task the links of the one it follows, also those the viewer can't see. They are part of
 * the new task, so they aren't logged one by one, and nothing mentions them to the viewer.
 */
export async function copyLinks(tx: Tx, viewer: Viewer, fromId: string, toId: string) {
  const rows = await tx
    .select()
    .from(links)
    .where(and(eq(links.householdId, viewer.householdId), isNull(links.removedAt), or(eq(links.aId, fromId), eq(links.bId, fromId))))
    .orderBy(asc(links.id));
  if (rows.length === 0) return;
  const copies = rows.map((link) => {
    const other = link.aId === fromId ? { type: link.bType, id: link.bId } : { type: link.aType, id: link.aId };
    const [a, b] = [{ type: "task" as const, id: toId }, other].sort((x, y) => (x.id < y.id ? -1 : 1));
    return { householdId: viewer.householdId, aType: a.type, aId: a.id, bType: b.type, bId: b.id };
  });
  await tx.insert(links).values(copies);
}

/** Whether anyone linked or unlinked a task since it was made. Links it was made with share its exact time. */
export async function hasNewLinks(tx: Tx, task: { id: string }): Promise<boolean> {
  const rows = await tx
    .select({ id: links.id })
    .from(links)
    .innerJoin(tasks, eq(tasks.id, task.id))
    .where(and(or(eq(links.aId, task.id), eq(links.bId, task.id)), or(gt(links.version, 1), ne(links.createdAt, tasks.createdAt))))
    .limit(1);
  return rows.length > 0;
}

/**
 * Reverses the links one chat message made or removed, by the same rules as for items: a link
 * that anyone changed since is left alone. Call it after the items are locked.
 */
export async function undoLinks(tx: Tx, viewer: Viewer, batchId: string) {
  const inBatch = and(
    eq(activityLog.batchId, batchId),
    eq(activityLog.householdId, viewer.householdId),
    eq(activityLog.actorId, viewer.userId),
    eq(activityLog.itemType, "link"),
  );
  const undone: string[] = [];
  const skipped: { id: string; latest: null }[] = [];
  const ids = (await tx.selectDistinct({ id: activityLog.itemId }).from(activityLog).where(inBatch)).map((row) => row.id);
  if (ids.length === 0) return { undone, skipped };

  const locked = await tx.select().from(links).where(inArray(links.id, ids)).orderBy(asc(links.id)).for("update");
  // Read after locking, so a second press sees what the first one did.
  const entries = await tx.select().from(activityLog).where(inBatch).orderBy(asc(activityLog.version));
  const { aTask, aEvent, aNote, aDashboard, bTask, bEvent, bNote, bDashboard } = ends;
  // Deleted ends still count: the items may have been undone a moment ago.
  const visible = await tx
    .select({
      id: links.id,
      ends: sql<("private" | "shared" | null)[]>`json_build_array(${aTask.visibility}, ${aEvent.visibility}, ${aNote.visibility}, ${aDashboard.visibility}, ${bTask.visibility}, ${bEvent.visibility}, ${bNote.visibility}, ${bDashboard.visibility})`,
    })
    .from(links)
    .leftJoin(aTask, joinEnd.aTask)
    .leftJoin(aEvent, joinEnd.aEvent)
    .leftJoin(bTask, joinEnd.bTask)
    .leftJoin(bEvent, joinEnd.bEvent)
    .leftJoin(aNote, joinEnd.aNote)
    .leftJoin(bNote, joinEnd.bNote)
    .leftJoin(aDashboard, joinEnd.aDashboard)
    .leftJoin(bDashboard, joinEnd.bDashboard)
    .where(and(inArray(links.id, ids), bothEndsAccessibleTo(viewer)));

  for (const id of ids) {
    const made = sinceUndo(entries.filter((entry) => entry.itemId === id));
    if (made.length === 0) {
      undone.push(id); // Already done by an earlier press.
      continue;
    }
    const link = locked.find((row) => row.id === id);
    const seen = visible.find((row) => row.id === id);
    if (!link || !seen || !isUntouched(made, link.version)) {
      skipped.push({ id, latest: null });
      continue;
    }
    const [was, is] = [link.removedAt === null, made[0].before.linked === true];
    const saved = await change(tx, link, is);
    const visibility = visibilityOf(seen.ends.map((end) => ({ visibility: end })));
    await log(tx, viewer, { source: "user", batchId }, saved, { action: "undo", visibility, was, is });
    undone.push(id);
  }
  return { undone, skipped };
}
