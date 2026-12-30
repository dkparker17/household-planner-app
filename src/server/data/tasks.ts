import "server-only";
import { and, asc, between, desc, eq, getTableColumns, gt, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { tasks, taskTags } from "../db/schema";
import type { Database } from "../db/types";
import { uncheckAll, type SavedPage } from "../../lib/page";
import { MAX_INTERVAL, nextDueDate, REPEATS, repeatDayOf, type TaskRepeats } from "../../lib/repeats";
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
  lockTags,
  toItemPage,
  type ItemPage,
  onlyGiven,
  plainDate,
  plainTime,
  refuseInput,
  withEdits,
  type Days,
  type ItemRefusal,
  type PlaceRefusal,
  type Tagged,
} from "./items";
import { copyLinks, hasNewLinks } from "./links";
import { checkPlace, homeColumn, lockPlaces } from "./places";
import type { Viewer } from "./viewer";

type Row = typeof tasks.$inferSelect;
type TaggedRow = Tagged<Row>;

/** One member's ID, "both", or null for nobody in particular. */
export type Assignee = string | null;

/** What leaves the server. Household and deletion details stay behind. */
export type Task = Pick<Row, "id" | "ownerId" | "visibility" | "title" | "dueDate" | "dueTime" | "priority" | "version"> &
  ItemPage & {
    assigneeId: Assignee;
    completedAt: string | null;
    /** How often it comes back, or null if it happens once. */
    repeats: TaskRepeats | null;
    tagIds: string[];
    /** Its home dashboard, if it has one that the viewer can open. */
    dashboardId: string | null;
  };

/** A task in a list. Its page can be long, so it is loaded only when the task is opened. */
export type TaskSummary = Omit<Task, keyof ItemPage> & { hasPage: boolean };

export type Refusal =
  | ItemRefusal<Task>
  | PlaceRefusal
  | { ok: false; reason: "must_be_shared" | "unknown_assignee" }
  /** `ends_before_start`: its last date is before its due date. */
  | { ok: false; reason: "needs_due_date" | "time_needs_date" | "ends_before_start" };

export type Result = { ok: true; task: Task } | Refusal;
/**
 * `changed` is false when there was nothing to do, and so nothing to undo. `next` is when a task
 * that repeats is due again, if finishing it added that one.
 */
export type ToggleResult = { ok: true; task: Task; changed: boolean; next?: string } | Refusal;

const { edits, ...shared } = itemFields;
const fields = {
  ...shared,
  dueDate: plainDate.nullable(),
  dueTime: plainTime.nullable(),
  priority: z.enum(["normal", "high"]),
  assigneeId: z.union([z.literal("both"), z.uuid()]).nullable(),
  dashboardId: homeField,
  repeats: z
    .strictObject({
      every: z.enum(REPEATS),
      interval: z.int().min(1).max(MAX_INTERVAL).default(1),
      until: plainDate.nullable().default(null),
    })
    .nullable(),
};

// Strict, so a caller that sends an owner or household is refused rather than ignored.
const newTask = z.strictObject({
  ...fields,
  page: fields.page.prefault([]),
  dueDate: fields.dueDate.default(null),
  dueTime: fields.dueTime.default(null),
  priority: fields.priority.default("normal"),
  assigneeId: fields.assigneeId.default(null),
  tagIds: fields.tagIds.default([]),
  dashboardId: fields.dashboardId.default(null),
  repeats: fields.repeats.default(null),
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
  dueTime: tasks.dueTime,
  priority: tasks.priority,
  version: tasks.version,
  completedAt: tasks.completedAt,
  hasPage: sql<boolean>`case when ${tasks.blocks} is null then ${tasks.notes} <> '' else ${tasks.blocks} <> '[]' end`,
  tagIds: tagIdsColumn,
  dashboardId: homeColumn(viewer, tasks.dashboardId),
  repeats: tasks.repeats,
  repeatInterval: tasks.repeatInterval,
  repeatUntil: tasks.repeatUntil,
});

const toAssignee = (row: Pick<Row, "assigneeId" | "forBoth">): Assignee => (row.forBoth ? "both" : row.assigneeId);

const toRepeats = (row: Pick<Row, "repeats" | "repeatInterval" | "repeatUntil">): TaskRepeats | null =>
  row.repeats && { every: row.repeats, interval: row.repeatInterval!, until: row.repeatUntil };

/** Always sets every column of a value, so changing one can't leave another behind. */
const toColumns = <T extends { assigneeId?: Assignee; page?: SavedPage; repeats?: TaskRepeats | null }>({
  assigneeId,
  page,
  repeats,
  ...rest
}: T) => ({
  ...rest,
  ...page,
  ...(assigneeId !== undefined && {
    assigneeId: assigneeId === "both" ? null : assigneeId,
    forBoth: assigneeId === "both",
  }),
  ...(repeats !== undefined && {
    repeats: repeats?.every ?? null,
    repeatInterval: repeats?.interval ?? null,
    repeatUntil: repeats?.until ?? null,
  }),
});

function toTask(row: TaggedRow): Task {
  const { id, ownerId, visibility, title, dueDate, dueTime, priority, version, tagIds } = row;
  const completedAt = row.completedAt?.toISOString() ?? null;
  const assigneeId = toAssignee(row);
  const page = toItemPage(storedPage(row, row.notes), row.notes);
  return { id, ownerId, assigneeId, visibility, title, ...page, dueDate, dueTime, priority, version, tagIds, dashboardId: row.home ?? null, completedAt, repeats: toRepeats(row) };
}

async function list(db: Database, viewer: Viewer, which: SQL | undefined): Promise<TaskSummary[]> {
  const rows = await db
    .select(summaryColumns(viewer))
    .from(tasks)
    .where(and(accessibleTo(viewer, tasks), isNull(tasks.deletedAt), which))
    .orderBy(
      sql`${tasks.dueDate} asc nulls last`,
      sql`${tasks.dueTime} asc nulls last`,
      desc(eq(tasks.priority, "high")),
      asc(tasks.createdAt),
      asc(tasks.id),
    );
  return rows.map(({ forBoth, repeats, repeatInterval, repeatUntil, ...row }) => ({
    ...row,
    repeats: toRepeats({ repeats, repeatInterval, repeatUntil }),
    assigneeId: toAssignee({ ...row, forBoth }),
    completedAt: row.completedAt?.toISOString() ?? null,
  }));
}

/** Open tasks, plus recently finished ones. The device decides which of those were today. */
export async function listTasks(db: Database, viewer: Viewer) {
  // Two days covers "today" in every time zone.
  return list(db, viewer, or(isNull(tasks.completedAt), gt(tasks.completedAt, sql`now() - interval '2 days'`)));
}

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
export async function listTasksIn(db: Database, viewer: Viewer, dashboardIds: string[]) {
  return list(db, viewer, inArray(tasks.dashboardId, dashboardIds));
}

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
  fields: ["title", "notes", "blocks", "blocksFormat", "blocksText", "dueDate", "dueTime", "priority", "assigneeId", "forBoth", "completedAt", "dashboardId", "repeats", "repeatInterval", "repeatDay", "repeatUntil"],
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

type Rule = Pick<Row, "dueDate" | "repeats" | "repeatDay" | "repeatUntil">;

/**
 * Checks a repeating task has the dates it needs, and works out the day of the month it comes back
 * to. That stays the original one until the due date or the pattern changes.
 */
function checkRepeats(
  next: Omit<Rule, "repeatDay">,
  before?: Rule,
): { ok: true; repeatDay: number | null } | { ok: false; reason: "needs_due_date" | "ends_before_start" } {
  const { dueDate, repeats, repeatUntil } = next;
  if (!repeats) return { ok: true, repeatDay: null };
  if (!dueDate) return { ok: false, reason: "needs_due_date" };
  if (repeatUntil && repeatUntil < dueDate) return { ok: false, reason: "ends_before_start" };
  const same = before?.dueDate === dueDate && before.repeats === repeats;
  return { ok: true, repeatDay: same ? before.repeatDay : repeatDayOf(repeats, dueDate) };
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
  if (values.dueTime && !values.dueDate) return { ok: false, reason: "time_needs_date" };
  const rule = checkRepeats({ dueDate: values.dueDate, repeats: values.repeats ?? null, repeatUntil: values.repeatUntil ?? null });
  if (!rule.ok) return rule;

  return db.transaction(async (tx): Promise<Result> => {
    if (values.dashboardId) await lockPlaces(tx, viewer);
    const place = await checkPlace(tx, viewer, "dashboardId", values, true);
    const refusal =
      (await checkAssignment(tx, viewer, { assigneeId: null, ...values, ownerId: viewer.userId })) ??
      (place.ok ? null : place) ??
      (await checkTags(tx, viewer, tagIds));
    if (refusal) return refusal;
    return { ok: true, task: await taskStore.insert(tx, { ...values, repeatDay: rule.repeatDay }, tagIds, { viewer, origin }) };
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
    // Taking the date away takes its time too, whoever asks and whatever they knew about it.
    if (changes.dueDate === null) changes.dueTime ??= null;
    const next = { ...row, ...changes };
    const place = await checkPlace(tx, viewer, "dashboardId", next, "dashboardId" in changes, { visibility: row.visibility, home: row.home ?? null });
    const rule = checkRepeats(next, row);
    const refusal =
      checkOwner(viewer, row, next) ??
      (await checkAssignment(tx, viewer, next)) ??
      (place.ok ? null : place) ??
      (rule.ok ? null : rule) ??
      (next.dueTime && !next.dueDate ? { ok: false as const, reason: "time_needs_date" as const } : null) ??
      (await checkTags(tx, viewer, changes.tagIds));
    if (refusal) return refusal;
    const worked = { ...(place.ok && place.changes), ...(rule.ok && { repeatDay: rule.repeatDay }) };
    return { ok: true, task: await taskStore.save(tx, row, { ...changes, ...worked }, { viewer, origin, action: "update" }) };
  });
}

/**
 * The person's date, from their device, because the server doesn't know where they are. Every time
 * zone is within a day of the server's own date, so anything else is a wrong clock and is ignored.
 */
function dateFor(today: unknown): string {
  const here = new Date().toISOString().slice(0, 10);
  const given = plainDate.safeParse(today);
  return given.success && Math.abs(Date.parse(given.data) - Date.parse(here)) <= 86_400_000 ? given.data : here;
}

/**
 * Whether finishing this task made a next one that is still there, and locks it. Also true if its owner
 * has made it private, because there must still be only one. The database's rules would hide that one,
 * so this asks a function that may look past them and answers only yes or no.
 */
async function lockNext(tx: Tx, { nextTaskId }: Row): Promise<boolean> {
  if (!nextTaskId) return false;
  const [{ found }] = await tx.select({ found: sql<boolean>`lock_next_task(${nextTaskId})` }).from(sql`(select 1) one`);
  return found;
}

/**
 * Makes the next one of a repeating task that is being finished, and returns its ID and date. The locks on
 * the task and on places are held, so it can happen only once.
 */
async function makeNext(tx: Tx, viewer: Viewer, row: TaggedRow, today: string, origin: Origin): Promise<{ id: string; dueDate: string } | null> {
  const repeats = toRepeats(row);
  const dueDate = repeats && nextDueDate(repeats, row.repeatDay, row.dueDate!, today);
  if (!dueDate || (await lockNext(tx, row))) return null;
  const { visibility, title, dueTime, priority, assigneeId, forBoth, dashboardId, repeatInterval, repeatDay, repeatUntil } = row;
  const page = storedPage(row, row.notes);
  const next = await taskStore.insert(
    tx,
    {
      ...{ visibility, title, priority, assigneeId, forBoth, dashboardId, dueDate, dueTime },
      ...{ repeats: row.repeats, repeatInterval, repeatDay, repeatUntil },
      ...page,
      blocks: uncheckAll(page.blocks),
    },
    await lockTags(tx, viewer, row.tagIds),
    { viewer, origin },
    row.ownerId,
  );
  await copyLinks(tx, viewer, row.id, next.id);
  return { id: next.id, dueDate };
}

/** When a finished task is opened again, its next one goes, unless someone has done anything with it. */
async function removeNext(tx: Tx, viewer: Viewer, row: Row, origin: Origin) {
  if (!(await lockNext(tx, row))) return;
  const [next] = await taskStore.lockAll(tx, viewer, [row.nextTaskId!]);
  // Not there means its owner hid it, which counts as having done something with it.
  if (!next || next.version !== 1 || (await hasNewLinks(tx, next))) return;
  const [tagged] = await taskStore.withTags(tx, viewer, [next]);
  await taskStore.save(tx, tagged, { deletedAt: new Date() }, { viewer, origin, action: "delete" });
}

/**
 * Needs no version: "this is done" stays true whatever else was edited. Finishing a task that
 * repeats creates the next one. `today` is the date on the person's device.
 */
export async function setTaskCompleted(
  db: Database,
  viewer: Viewer,
  id: string,
  completed: boolean,
  origin: Origin = FROM_USER,
  today?: unknown,
): Promise<ToggleResult> {
  if (typeof completed !== "boolean") return { ok: false, reason: "invalid" };
  return taskStore.withLocked(db, viewer, id, { places: true }, async (tx, row): Promise<ToggleResult> => {
    // Both people ticking the same task is fine. The first time is kept.
    if ((row.completedAt !== null) === completed) return { ok: true, task: toTask(row), changed: false };
    if (!completed) {
      await removeNext(tx, viewer, row, origin);
      return { ok: true, task: await taskStore.save(tx, row, { completedAt: null }, { viewer, origin, action: "reopen" }), changed: true };
    }
    const next = await makeNext(tx, viewer, row, dateFor(today), origin);
    const changes = { completedAt: new Date(), ...(next && { nextTaskId: next.id }) };
    const task = await taskStore.save(tx, row, changes, { viewer, origin, action: "complete" });
    return { ok: true, task, changed: true, ...(next && { next: next.dueDate }) };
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
  const expected = { seen: { version: seenVersion }, state: deleted ? "deleted" : "current", places: !deleted } as const;
  return taskStore.withLocked(db, viewer, id, expected, async (tx, row): Promise<Result> => {
    if (!deleted) await removeNext(tx, viewer, row, FROM_USER);
    const undone = deleted ? { deletedAt: null } : { completedAt: null };
    const by = { viewer, origin: FROM_USER, action: deleted ? "restore" : "reopen" } as const;
    return { ok: true, task: await taskStore.save(tx, row, undone, by) };
  });
}

/** Locks several tasks before changing them one by one. */
export async function lockTasks(tx: Tx, viewer: Viewer, ids: string[]) {
  await taskStore.lockAll(tx, viewer, ids);
}
