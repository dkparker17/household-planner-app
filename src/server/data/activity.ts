import "server-only";
import { and, desc, eq, or, sql } from "drizzle-orm";
import { activityLog, tasks } from "../db/schema";
import type { Database } from "../db/types";
import { accessibleTo } from "./access";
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
  createdAt: string;
};

/**
 * Recent changes, newest first. The viewer must be allowed to see the task as it is
 * now, and the entry as it was then. Deleted tasks still count, or deleting would be invisible.
 */
export async function listActivity(db: Database, viewer: Viewer, limit = 50): Promise<Activity[]> {
  const rows = await db
    .select({
      id: activityLog.id,
      actorId: activityLog.actorId,
      source: activityLog.source,
      action: activityLog.action,
      itemType: activityLog.itemType,
      itemId: activityLog.itemId,
      title: tasks.title,
      changed: sql<string[]>`array(select jsonb_object_keys(${activityLog.after}) order by 1)`,
      createdAt: activityLog.createdAt,
    })
    .from(activityLog)
    .innerJoin(tasks, and(eq(activityLog.itemType, "task"), eq(tasks.id, activityLog.itemId)))
    .where(
      and(
        eq(activityLog.householdId, viewer.householdId),
        accessibleTo(viewer),
        or(eq(activityLog.visibility, "shared"), eq(activityLog.itemOwnerId, viewer.userId)),
      ),
    )
    .orderBy(desc(activityLog.createdAt), desc(activityLog.id))
    .limit(Math.min(Math.max(Math.trunc(limit) || 1, 1), 100));
  return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
}
