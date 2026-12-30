import "server-only";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { activityLog, dashboards, events, links, notes, tasks } from "../db/schema";
import type { Database } from "../db/types";
import { accessibleTo } from "./access";
import { bothEndsAccessibleTo, bothTitles, ends, joinEnd } from "./link-ends";
import type { Viewer } from "./viewer";

export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Entry = typeof activityLog.$inferSelect;

/**
 * Where a change came from. A batch is every change made from one chat message,
 * so they can be undone together. Set by the server, never by the browser or the model.
 */
export type Origin = { source: "user"; batchId?: string } | { source: "claude"; batchId: string };
export const FROM_USER: Origin = { source: "user" };

/** The one place that adds entries. Takes a transaction, so a change and its entry are saved together. */
export async function record(
  tx: Tx,
  viewer: Viewer,
  origin: Origin,
  entry: Pick<Entry, "action" | "itemType" | "itemId" | "itemOwnerId" | "visibility" | "version" | "before" | "after">,
) {
  await tx.insert(activityLog).values({
    ...entry,
    householdId: viewer.householdId,
    actorId: viewer.userId,
    source: origin.source,
    batchId: origin.batchId ?? null,
  });
}

/** What leaves the server. Old and new values stay behind; only the names of the changed fields go out. */
export type Activity = Pick<Entry, "id" | "actorId" | "source" | "action" | "itemType" | "itemId"> & {
  title: string;
  changed: string[];
  /** The single dates of a repeating event that it changed. */
  dates: { date: string; deleted: boolean }[];
  createdAt: string;
};

const columns = {
  id: activityLog.id,
  actorId: activityLog.actorId,
  source: activityLog.source,
  action: activityLog.action,
  itemType: activityLog.itemType,
  itemId: activityLog.itemId,
  title: sql<string>`coalesce(${tasks.title}, ${events.title}, ${notes.title}, ${dashboards.title}, ${bothTitles})`,
  changed: sql<string[]>`array(select jsonb_object_keys(${activityLog.after}) order by 1)`,
  dates: sql<Activity["dates"]>`(
    select coalesce(
      json_agg(json_build_object('date', d.key, 'deleted', coalesce(d.value ->> 'deleted', '') = 'true') order by d.key),
      '[]'::json
    ) from jsonb_each(${activityLog.after} -> 'dates') d
  )`,
  createdAt: activityLog.createdAt,
};
const itsTask = and(eq(activityLog.itemType, "task"), eq(tasks.id, activityLog.itemId));
const itsEvent = and(eq(activityLog.itemType, "event"), eq(events.id, activityLog.itemId));
const itsNote = and(eq(activityLog.itemType, "note"), eq(notes.id, activityLog.itemId));
const itsDashboard = and(eq(activityLog.itemType, "dashboard"), eq(dashboards.id, activityLog.itemId));
const itsLink = and(eq(activityLog.itemType, "link"), eq(links.id, activityLog.itemId));

/**
 * The viewer must be allowed to see the item as it is now, and the entry as it was
 * then. Deleted items still count, or deleting would be invisible.
 */
const visibleTo = (viewer: Viewer) =>
  and(
    eq(activityLog.householdId, viewer.householdId),
    // Each entry joins one item or link, and a filter is never true for an empty side.
    or(
      accessibleTo(viewer, tasks),
      accessibleTo(viewer, events),
      accessibleTo(viewer, notes),
      accessibleTo(viewer, dashboards),
      bothEndsAccessibleTo(viewer),
    ),
    or(eq(activityLog.visibility, "shared"), eq(activityLog.itemOwnerId, viewer.userId)),
  );

/** Recent changes, newest first. */
export async function listActivity(db: Database, viewer: Viewer, limit = 50): Promise<Activity[]> {
  const rows = await db
    .select(columns)
    .from(activityLog)
    .leftJoin(tasks, itsTask)
    .leftJoin(events, itsEvent)
    .leftJoin(notes, itsNote)
    .leftJoin(dashboards, itsDashboard)
    .leftJoin(links, itsLink)
    .leftJoin(ends.aTask, joinEnd.aTask)
    .leftJoin(ends.aEvent, joinEnd.aEvent)
    .leftJoin(ends.bTask, joinEnd.bTask)
    .leftJoin(ends.bEvent, joinEnd.bEvent)
    .leftJoin(ends.aNote, joinEnd.aNote)
    .leftJoin(ends.bNote, joinEnd.bNote)
    .leftJoin(ends.aDashboard, joinEnd.aDashboard)
    .leftJoin(ends.bDashboard, joinEnd.bDashboard)
    .where(visibleTo(viewer))
    .orderBy(desc(activityLog.createdAt), desc(activityLog.id))
    .limit(Math.min(Math.max(Math.trunc(limit) || 1, 1), 100));
  return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
}

/** What each chat message changed, oldest first, by batch ID. */
export async function listBatches(
  db: Database,
  viewer: Viewer,
  batchIds: string[],
): Promise<Map<string, Activity[]>> {
  const batches = new Map<string, Activity[]>();
  if (batchIds.length === 0) return batches;
  const rows = await db
    .select({ ...columns, batchId: activityLog.batchId })
    .from(activityLog)
    .leftJoin(tasks, itsTask)
    .leftJoin(events, itsEvent)
    .leftJoin(notes, itsNote)
    .leftJoin(dashboards, itsDashboard)
    .leftJoin(links, itsLink)
    .leftJoin(ends.aTask, joinEnd.aTask)
    .leftJoin(ends.aEvent, joinEnd.aEvent)
    .leftJoin(ends.bTask, joinEnd.bTask)
    .leftJoin(ends.bEvent, joinEnd.bEvent)
    .leftJoin(ends.aNote, joinEnd.aNote)
    .leftJoin(ends.bNote, joinEnd.bNote)
    .leftJoin(ends.aDashboard, joinEnd.aDashboard)
    .leftJoin(ends.bDashboard, joinEnd.bDashboard)
    .where(and(visibleTo(viewer), eq(activityLog.actorId, viewer.userId), inArray(activityLog.batchId, batchIds)))
    .orderBy(asc(activityLog.createdAt), asc(activityLog.version), asc(activityLog.id));
  for (const { batchId, ...row } of rows) {
    const batch = batches.get(batchId!) ?? [];
    batch.push({ ...row, createdAt: row.createdAt.toISOString() });
    batches.set(batchId!, batch);
  }
  return batches;
}
