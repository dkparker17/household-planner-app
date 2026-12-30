import "server-only";
import { and, asc, between, desc, eq, getTableColumns, gt, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { tasks, taskTags } from "../db/schema";
import type { Database } from "../db/types";
import type { SavedPage } from "../../lib/page";
import { storedPage } from "../page/stored";
import { accessibleTo } from "./access";
import { FROM_USER, type Origin, type Tx } from "./activity";
import {
  checkOwner,
  checkTags,
  dayRange,
  homeField,
  isMember,
  itemFields,
  itemStore,
  toItemPage,
  type ItemPage,
  onlyGiven,
  plainDate,
  refuseInput,
  withEdits,
  type Days,
  type ItemRefusal,
  type PlaceRefusal,
  type Tagged,
} from "./items";
import { checkPlace, homeColumn, lockPlaces } from "./places";
import type { Viewer } from "./viewer";

type Row = typeof tasks.$inferSelect;
type TaggedRow = Tagged<Row>;

/** One member's ID, "both", or null for nobody in particular. */
export type Assignee = string | null;

/** What leaves the server. Household and deletion details stay behind. */
export type Task = Pick<Row, "id" | "ownerId" | "visibility" | "title" | "dueDate" | "priority" | "version"> &
  ItemPage & {
    assigneeId: Assignee;
    completedAt: string | null;
    tagIds: string[];
    /** Its home dashboard, if it has one that the viewer can open. */
    dashboardId: string | null;
  };

/** A task in a list. Its page can be long, so it is loaded only when the task is opened. */
export type TaskSummary = Omit<Task, keyof ItemPage> & { hasPage: boolean };

export type Refusal = ItemRefusal<Task> | PlaceRefusal | { ok: false; reason: "must_be_shared" | "unknown_assignee" };

export type Result = { ok: true; task: Task } | Refusal;
/** `changed` is false when there was nothing to do, and so nothing to undo. */
export type ToggleResult = { ok: true; task: Task; changed: boolean } | Refusal;

const { edits, ...shared } = itemFields;
const fields = {
  ...shared,
  dueDate: plainDate.nullable(),
  priority: z.enum(["normal", "high"]),
  assigneeId: z.union([z.literal("both"), z.uuid()]).nullable(),
  dashboardId: homeField,
};

// Strict, so a caller that sends an owner or household is refused rather than ignored.
const newTask = z.strictObject({
  ...fields,
  page: fields.page.prefault([]),
  dueDate: fields.dueDate.default(null),
  priority: fields.priority.default("normal"),
  assigneeId: fields.assigneeId.default(null),
  tagIds: fields.tagIds.default([]),
  dashboardId: fields.dashboardId.default(null),
});
const taskChanges = z.strictObject({ ...fields, edits }).partial().transform(onlyGiven);
const taskId = z.uuid();
const undoAction = z.enum(["complete", "delete"]);

export type NewTask = z.input<typeof newTask>;
export type TaskChanges = z.input<typeof taskChanges>;
export type UndoAction = z.infer<typeof undoAction>;

const tagIdsColumn = sql<string[]>`(
  select coalesce(json_agg(tag_id order by tag_id), '[]'::json) from task_tags where task_id = "tasks"."id"
)`;

const summaryColumns = (viewer: Viewer) => ({
  id: tasks.id,
  ownerId: tasks.ownerId,
  assigneeId: tasks.assigneeId,
  forBoth: tasks.forBoth,
  visibility: tasks.visibility,
  title: tasks.title,
  dueDate: tasks.dueDate,
  priority: tasks.priority,
  version: tasks.version,
  completedAt: tasks.completedAt,
  hasPage: sql<boolean>`case when ${tasks.blocks} is null then ${tasks.notes} <> '' else ${tasks.blocks} <> '[]' end`,
  tagIds: tagIdsColumn,
  dashboardId: homeColumn(viewer, tasks.dashboardId),
});

const toAssignee = (row: Pick<Row, "assigneeId" | "forBoth">): Assignee => (row.forBoth ? "both" : row.assigneeId);

/** Always sets both columns, so changing one can't leave the other behind. */
const toColumns = <T extends { assigneeId?: Assignee; page?: SavedPage }>({ assigneeId, page, ...rest }: T) => ({
  ...rest,
  ...page,
  ...(assigneeId !== undefined && {
    assigneeId: assigneeId === "both" ? null : assigneeId,
    forBoth: assigneeId === "both",
  }),
});

function toTask(row: TaggedRow): Task {
  const { id, ownerId, visibility, title, dueDate, priority, version, tagIds } = row;
  const completedAt = row.completedAt?.toISOString() ?? null;
  const assigneeId = toAssignee(row);
  const page = toItemPage(storedPage(row, row.notes), row.notes);
  return { id, ownerId, assigneeId, visibility, title, ...page, dueDate, priority, version, tagIds, dashboardId: row.home ?? null, completedAt };
}

async function list(db: Database, viewer: Viewer, which: SQL | undefined): Promise<TaskSummary[]> {
  const rows = await db
    .select(summaryColumns(viewer))
    .from(tasks)
    .where(and(accessibleTo(viewer, tasks), isNull(tasks.deletedAt), which))
    .orderBy(
      sql`${tasks.dueDate} asc nulls last`,
      desc(eq(tasks.priority, "high")),
      asc(tasks.createdAt),
      asc(tasks.id),
    );
  return rows.map(({ forBoth, ...row }) => ({
    ...row,
    assigneeId: toAssignee({ ...row, forBoth }),
    completedAt: row.completedAt?.toISOString() ?? null,
  }));
}

/** Open tasks, plus recently finished ones. The device decides which of those were today. */
export const listTasks = (db: Database, viewer: Viewer) =>
  // Two days covers "today" in every time zone.
  list(db, viewer, or(isNull(tasks.completedAt), gt(tasks.completedAt, sql`now() - interval '2 days'`)));

/** Finished tasks that were due on these days, however long ago. The calendar keeps showing them. */
export async function listFinishedTasks(
  db: Database,
  viewer: Viewer,
  days: Days,
): Promise<{ ok: true; tasks: TaskSummary[] } | { ok: false; reason: "invalid" }> {
  const parsed = dayRange.safeParse(days);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const { from, to } = parsed.data;
  return { ok: true, tasks: await list(db, viewer, and(isNotNull(tasks.completedAt), between(tasks.dueDate, from, to))) };
}

/** Every task in these dashboards, finished ones too. Expects dashboards the viewer may see. */
export const listTasksIn = (db: Database, viewer: Viewer, dashboardIds: string[]) =>
  list(db, viewer, inArray(tasks.dashboardId, dashboardIds));

/** One task with its page, for opening it. */
export async function getTask(db: Database, viewer: Viewer, id: string): Promise<Result> {
  if (!taskId.safeParse(id).success) return { ok: false, reason: "invalid" };
  const [row] = await db
    .select({ ...getTableColumns(tasks), tagIds: tagIdsColumn, home: homeColumn(viewer, tasks.dashboardId) })
    .from(tasks)
    .where(and(eq(tasks.id, id), accessibleTo(viewer, tasks), isNull(tasks.deletedAt)));
  return row ? { ok: true, task: toTask(row) } : { ok: false, reason: "not_found" };
}

export const taskStore = itemStore<Row, Task>({
  type: "task",
  table: tasks,
  tagPairs: { table: taskTags, itemKey: "taskId" },
  original: "notes",
  fields: ["title", "notes", "blocks", "blocksFormat", "blocksText", "dueDate", "priority", "assigneeId", "forBoth", "completedAt", "dashboardId"],
  home: "dashboardId",
  toItem: toTask,
});

/** The assignment rules. The database enforces the same ones as constraints. */
async function checkAssignment(
  db: Pick<Database, "select">,
  viewer: Viewer,
  task: Pick<Row, "ownerId" | "assigneeId" | "visibility"> & { forBoth?: boolean },
): Promise<Refusal | null> {
  if (task.forBoth && task.visibility === "private") return { ok: false, reason: "must_be_shared" };
  if (!task.assigneeId) return null;
  if (!(await isMember(db, viewer, task.assigneeId))) return { ok: false, reason: "unknown_assignee" };
  if (task.visibility === "private" && task.assigneeId !== task.ownerId) {
    return { ok: false, reason: "must_be_shared" };
  }
  return null;
}

export async function createTask(
  db: Database,
  viewer: Viewer,
  input: NewTask,
  origin: Origin = FROM_USER,
): Promise<Result> {
  const parsed = newTask.safeParse(input);
  if (!parsed.success) return refuseInput(parsed.error);
  const { tagIds, ...rest } = parsed.data;
  const values = toColumns(rest);

  return db.transaction(async (tx): Promise<Result> => {
    if (values.dashboardId) await lockPlaces(tx, viewer);
    const place = await checkPlace(tx, viewer, "dashboardId", values, true);
    const refusal =
      (await checkAssignment(tx, viewer, { assigneeId: null, ...values, ownerId: viewer.userId })) ??
      (place.ok ? null : place) ??
      (await checkTags(tx, viewer, tagIds));
    if (refusal) return refusal;
    return { ok: true, task: await taskStore.insert(tx, values, tagIds, { viewer, origin }) };
  });
}

/** Edits a task, including who it is assigned to and whether it is shared. */
export async function updateTask(
  db: Database,
  viewer: Viewer,
  id: string,
  seenVersion: number,
  input: TaskChanges,
  origin: Origin = FROM_USER,
): Promise<Result> {
  const parsed = taskChanges.safeParse(input);
  if (!parsed.success) return refuseInput(parsed.error);
  const places = "dashboardId" in parsed.data || "visibility" in parsed.data;
  return taskStore.withLocked(db, viewer, id, { seen: { version: seenVersion }, places }, async (tx, row): Promise<Result> => {
    const edited = withEdits(parsed.data, storedPage(row, row.notes).blocks);
    if (!edited.ok) return edited;
    const changes = toColumns(edited.changes);
    const next = { ...row, ...changes };
    const place = await checkPlace(tx, viewer, "dashboardId", next, "dashboardId" in changes, { visibility: row.visibility, home: row.home ?? null });
    const refusal =
      checkOwner(viewer, row, next) ??
      (await checkAssignment(tx, viewer, next)) ??
      (place.ok ? null : place) ??
      (await checkTags(tx, viewer, changes.tagIds));
    if (refusal) return refusal;
    return { ok: true, task: await taskStore.save(tx, row, { ...changes, ...(place.ok && place.changes) }, { viewer, origin, action: "update" }) };
  });
}

/** Needs no version: "this is done" stays true whatever else was edited. */
export async function setTaskCompleted(
  db: Database,
  viewer: Viewer,
  id: string,
  completed: boolean,
  origin: Origin = FROM_USER,
): Promise<ToggleResult> {
  if (typeof completed !== "boolean") return { ok: false, reason: "invalid" };
  return taskStore.withLocked(db, viewer, id, {}, async (tx, row): Promise<ToggleResult> => {
    // Both people ticking the same task is fine. The first time is kept.
    if ((row.completedAt !== null) === completed) return { ok: true, task: toTask(row), changed: false };
    const action = completed ? "complete" : "reopen";
    const task = await taskStore.save(tx, row, { completedAt: completed ? new Date() : null }, { viewer, origin, action });
    return { ok: true, task, changed: true };
  });
}

/** Hides the task rather than erasing it, so it can be undone. */
export async function deleteTask(
  db: Database,
  viewer: Viewer,
  id: string,
  origin: Origin = FROM_USER,
): Promise<Result> {
  return taskStore.withLocked(db, viewer, id, {}, async (tx, row): Promise<Result> => {
    const by = { viewer, origin, action: "delete" } as const;
    return { ok: true, task: await taskStore.save(tx, row, { deletedAt: new Date() }, by) };
  });
}

/**
 * Reverses a completion or deletion, given the version that action returned.
 * Refused if anything has changed since.
 */
export async function undoTask(
  db: Database,
  viewer: Viewer,
  id: string,
  action: UndoAction,
  seenVersion: number,
): Promise<Result> {
  if (!undoAction.safeParse(action).success) return { ok: false, reason: "invalid" };
  const deleted = action === "delete";
  const expected = { seen: { version: seenVersion }, state: deleted ? "deleted" : "current" } as const;
  return taskStore.withLocked(db, viewer, id, expected, async (tx, row): Promise<Result> => {
    const undone = deleted ? { deletedAt: null } : { completedAt: null };
    const by = { viewer, origin: FROM_USER, action: deleted ? "restore" : "reopen" } as const;
    return { ok: true, task: await taskStore.save(tx, row, undone, by) };
  });
}

/** Locks several tasks before changing them one by one. */
export async function lockTasks(tx: Tx, viewer: Viewer, ids: string[]) {
  await taskStore.lockAll(tx, viewer, ids);
}
