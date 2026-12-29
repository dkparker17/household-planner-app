import "server-only";
import { and, asc, desc, eq, getTableColumns, gt, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { activityLog, householdMembers, tags, tasks, taskTags, type Snapshot } from "../db/schema";
import type { Database } from "../db/types";
import { accessibleTo } from "./access";
import { FROM_USER, record, type Origin, type Tx } from "./activity";
import type { Viewer } from "./viewer";

type Row = typeof tasks.$inferSelect;
type TaggedRow = Row & { tagIds: string[] };

/** What leaves the server. Household and deletion details stay behind. */
export type Task = Pick<
  Row,
  "id" | "ownerId" | "assigneeId" | "visibility" | "title" | "notes" | "dueDate" | "priority" | "version"
> & { completedAt: string | null; tagIds: string[] };

/** A task in a list. Its page can be long, so it is loaded only when the task is opened. */
export type TaskSummary = Omit<Task, "notes"> & { hasNotes: boolean };

export type Refusal =
  /** Doesn't exist, was deleted, or is private to someone else. Never says which. */
  | { ok: false; reason: "not_found" }
  /** Changed since the caller last saw it. Carries the latest version to show. */
  | { ok: false; reason: "conflict"; latest: Task }
  | { ok: false; reason: "invalid" | "owner_only" | "must_be_shared" | "unknown_assignee" | "unknown_tag" };

export type Result = { ok: true; task: Task } | Refusal;
/** `changed` is false when there was nothing to do, and so nothing to undo. */
export type ToggleResult = { ok: true; task: Task; changed: boolean } | Refusal;

// Postgres text can't hold a null character, so refuse it here with a clear answer.
const storable = (s: string) => !s.includes("\0");
const fields = {
  title: z.string().trim().min(1).max(200).refine(storable),
  // Not trimmed: spaces and line breaks can mean something in Markdown.
  notes: z.string().max(100_000).refine(storable),
  dueDate: z.iso
    .date()
    .refine((d) => d >= "2000-01-01" && d <= "2100-12-31")
    .nullable(),
  priority: z.enum(["normal", "high"]),
  assigneeId: z.uuid().nullable(),
  visibility: z.enum(["private", "shared"]),
  /** The full set, not additions. Sorted, so the same tags always look the same. */
  tagIds: z
    .array(z.uuid())
    .max(20)
    .transform((ids) => [...new Set(ids.map((id) => id.toLowerCase()))].sort()),
};

// Strict, so a caller that sends an owner or household is refused rather than ignored.
const newTask = z.strictObject({
  ...fields,
  notes: fields.notes.default(""),
  dueDate: fields.dueDate.default(null),
  priority: fields.priority.default("normal"),
  assigneeId: fields.assigneeId.default(null),
  tagIds: fields.tagIds.default([]),
});
// A field set to undefined means "leave it alone", never "clear it".
const taskChanges = z
  .strictObject(fields)
  .partial()
  .transform((changes) => {
    const given = Object.entries(changes).filter(([, value]) => value !== undefined);
    return Object.fromEntries(given) as typeof changes;
  });
const taskId = z.uuid();
const versionNumber = z.int().positive();
const undoAction = z.enum(["complete", "delete"]);

export type NewTask = z.input<typeof newTask>;
export type TaskChanges = z.input<typeof taskChanges>;
export type UndoAction = z.infer<typeof undoAction>;

const tagIdsColumn = sql<string[]>`(
  select coalesce(json_agg(tag_id order by tag_id), '[]'::json) from task_tags where task_id = "tasks"."id"
)`;

const summaryColumns = {
  id: tasks.id,
  ownerId: tasks.ownerId,
  assigneeId: tasks.assigneeId,
  visibility: tasks.visibility,
  title: tasks.title,
  dueDate: tasks.dueDate,
  priority: tasks.priority,
  version: tasks.version,
  completedAt: tasks.completedAt,
  hasNotes: sql<boolean>`${tasks.notes} <> ''`,
  tagIds: tagIdsColumn,
};

function toTask(row: TaggedRow): Task {
  const { id, ownerId, assigneeId, visibility, title, notes, dueDate, priority, version, tagIds } = row;
  const completedAt = row.completedAt?.toISOString() ?? null;
  return { id, ownerId, assigneeId, visibility, title, notes, dueDate, priority, version, tagIds, completedAt };
}

/** Open tasks, plus recently finished ones. The device decides which of those were today. */
export async function listTasks(db: Database, viewer: Viewer): Promise<TaskSummary[]> {
  const rows = await db
    .select(summaryColumns)
    .from(tasks)
    .where(
      and(
        accessibleTo(viewer),
        isNull(tasks.deletedAt),
        // Two days covers "today" in every time zone.
        or(isNull(tasks.completedAt), gt(tasks.completedAt, sql`now() - interval '2 days'`)),
      ),
    )
    .orderBy(
      sql`${tasks.dueDate} asc nulls last`,
      desc(eq(tasks.priority, "high")),
      asc(tasks.createdAt),
      asc(tasks.id),
    );
  return rows.map((row) => ({ ...row, completedAt: row.completedAt?.toISOString() ?? null }));
}

/** One task with its page, for opening it. */
export async function getTask(db: Database, viewer: Viewer, id: string): Promise<Result> {
  if (!taskId.safeParse(id).success) return { ok: false, reason: "invalid" };
  const [row] = await db
    .select({ ...getTableColumns(tasks), tagIds: tagIdsColumn })
    .from(tasks)
    .where(and(eq(tasks.id, id), accessibleTo(viewer), isNull(tasks.deletedAt)));
  return row ? { ok: true, task: toTask(row) } : { ok: false, reason: "not_found" };
}

/**
 * Finds a task the viewer may use and locks it until the transaction ends. If
 * someone else is changing it, this waits, then Postgres applies the access
 * filter again to the new state.
 */
async function lockTask(tx: Tx, viewer: Viewer, id: string, state: "current" | "deleted"): Promise<TaggedRow | undefined> {
  const [row] = await tx
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.id, id),
        accessibleTo(viewer),
        state === "current" ? isNull(tasks.deletedAt) : isNotNull(tasks.deletedAt),
      ),
    )
    .for("update");
  if (!row) return undefined;
  // A separate query on purpose: one that waited for the lock would return the tags from before it.
  const found = await tx
    .select({ tagId: taskTags.tagId })
    .from(taskTags)
    .where(eq(taskTags.taskId, row.id))
    .orderBy(asc(taskTags.tagId));
  return { ...row, tagIds: found.map((t) => t.tagId) };
}

const LOGGED = [
  "title",
  "notes",
  "dueDate",
  "priority",
  "assigneeId",
  "visibility",
  "completedAt",
  "deletedAt",
  "tagIds",
] as const;
type Changes = Partial<Pick<TaggedRow, (typeof LOGGED)[number]>>;
type Action = (typeof activityLog.$inferSelect)["action"];
type By = { viewer: Viewer; origin: Origin; action: Action };

const pick = (row: Changes, keys: readonly (typeof LOGGED)[number][]): Snapshot =>
  Object.fromEntries(keys.map((key) => [key, row[key]]));

/** The only way an existing task changes, so nothing can be saved without being logged. */
async function save(tx: Tx, row: TaggedRow, changes: Changes, by: By): Promise<Task> {
  const { tagIds, ...values } = changes;
  if (tagIds) {
    await tx.delete(taskTags).where(eq(taskTags.taskId, row.id));
    await addTags(tx, row, tagIds);
  }
  const [saved] = await tx
    .update(tasks)
    .set({ ...values, version: row.version + 1 })
    .where(eq(tasks.id, row.id)) // Already checked and locked by lockTask.
    .returning();
  const next = { ...saved, tagIds: tagIds ?? row.tagIds };
  const changed = LOGGED.filter((key) => JSON.stringify(row[key]) !== JSON.stringify(next[key]));
  await record(tx, by.viewer, by.origin, {
    action: by.action,
    itemType: "task",
    itemId: row.id,
    itemOwnerId: row.ownerId,
    // Private on either side of the change means the entry could reveal something private.
    visibility: row.visibility === "private" || next.visibility === "private" ? "private" : "shared",
    version: next.version,
    before: pick(row, changed),
    after: pick(next, changed),
  });
  return toTask(next);
}

async function addTags(tx: Tx, { householdId, id }: Pick<Row, "householdId" | "id">, tagIds: string[]) {
  if (tagIds.length === 0) return;
  await tx.insert(taskTags).values(tagIds.map((tagId) => ({ householdId, taskId: id, tagId })));
}

/**
 * Checks the tags belong to this household, and stops anyone deleting them until
 * this save finishes. Call it before changing `task_tags`, so that two people
 * can't each end up waiting for the other.
 */
async function checkTags(tx: Tx, viewer: Viewer, tagIds: string[] = []): Promise<Refusal | null> {
  if (tagIds.length === 0) return null;
  const found = await tx
    .select({ id: tags.id })
    .from(tags)
    .where(and(eq(tags.householdId, viewer.householdId), inArray(tags.id, tagIds)))
    .orderBy(asc(tags.id))
    .for("key share");
  return found.length === tagIds.length ? null : { ok: false, reason: "unknown_tag" };
}

/** The assignment rules. The database enforces the same two as constraints. */
async function checkAssignment(
  db: Pick<Database, "select">,
  viewer: Viewer,
  task: Pick<Row, "ownerId" | "assigneeId" | "visibility">,
): Promise<Refusal | null> {
  if (!task.assigneeId) return null;
  const [member] = await db
    .select({ userId: householdMembers.userId })
    .from(householdMembers)
    .where(
      and(
        eq(householdMembers.householdId, viewer.householdId),
        eq(householdMembers.userId, task.assigneeId),
      ),
    );
  if (!member) return { ok: false, reason: "unknown_assignee" };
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
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const { tagIds, ...rest } = parsed.data;
  const values = { ...rest, householdId: viewer.householdId, ownerId: viewer.userId };

  return db.transaction(async (tx): Promise<Result> => {
    const refusal = (await checkAssignment(tx, viewer, values)) ?? (await checkTags(tx, viewer, tagIds));
    if (refusal) return refusal;
    const [row] = await tx.insert(tasks).values(values).returning();
    await addTags(tx, row, tagIds);
    await record(tx, viewer, origin, {
      action: "create",
      itemType: "task",
      itemId: row.id,
      itemOwnerId: row.ownerId,
      visibility: row.visibility,
      version: row.version,
      before: {},
      after: pick({ ...row, tagIds }, LOGGED),
    });
    return { ok: true, task: toTask({ ...row, tagIds }) };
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
  const changes = taskChanges.safeParse(input);
  if (!changes.success || !taskId.safeParse(id).success || !versionNumber.safeParse(seenVersion).success) {
    return { ok: false, reason: "invalid" };
  }
  return db.transaction(async (tx): Promise<Result> => {
    const row = await lockTask(tx, viewer, id, "current");
    if (!row) return { ok: false, reason: "not_found" };
    if (row.version !== seenVersion) return { ok: false, reason: "conflict", latest: toTask(row) };

    const next = { ...row, ...changes.data };
    if (next.visibility !== row.visibility && row.ownerId !== viewer.userId) {
      return { ok: false, reason: "owner_only" };
    }
    const refusal =
      (await checkAssignment(tx, viewer, next)) ?? (await checkTags(tx, viewer, changes.data.tagIds));
    if (refusal) return refusal;
    return { ok: true, task: await save(tx, row, changes.data, { viewer, origin, action: "update" }) };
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
  if (!taskId.safeParse(id).success || typeof completed !== "boolean") return { ok: false, reason: "invalid" };
  return db.transaction(async (tx): Promise<ToggleResult> => {
    const row = await lockTask(tx, viewer, id, "current");
    if (!row) return { ok: false, reason: "not_found" };
    // Both people ticking the same task is fine. The first time is kept.
    if ((row.completedAt !== null) === completed) return { ok: true, task: toTask(row), changed: false };
    const action = completed ? "complete" : "reopen";
    const task = await save(tx, row, { completedAt: completed ? new Date() : null }, { viewer, origin, action });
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
  if (!taskId.safeParse(id).success) return { ok: false, reason: "invalid" };
  return db.transaction(async (tx): Promise<Result> => {
    const row = await lockTask(tx, viewer, id, "current");
    if (!row) return { ok: false, reason: "not_found" };
    return { ok: true, task: await save(tx, row, { deletedAt: new Date() }, { viewer, origin, action: "delete" }) };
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
  if (
    !taskId.safeParse(id).success ||
    !undoAction.safeParse(action).success ||
    !versionNumber.safeParse(seenVersion).success
  ) {
    return { ok: false, reason: "invalid" };
  }
  return db.transaction(async (tx): Promise<Result> => {
    const row = await lockTask(tx, viewer, id, action === "delete" ? "deleted" : "current");
    if (!row) return { ok: false, reason: "not_found" };
    if (row.version !== seenVersion) return { ok: false, reason: "conflict", latest: toTask(row) };
    const undone = action === "delete" ? { deletedAt: null } : { completedAt: null };
    const by = { viewer, origin: FROM_USER, action: action === "delete" ? "restore" : "reopen" } as const;
    return { ok: true, task: await save(tx, row, undone, by) };
  });
}

/** Locks several tasks at once, always in the same order, so two people can't block each other. */
export async function lockTasks(tx: Tx, viewer: Viewer, ids: string[]) {
  if (ids.length === 0) return;
  await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(inArray(tasks.id, ids), accessibleTo(viewer)))
    .orderBy(asc(tasks.id))
    .for("update");
}

export type BatchUndo =
  | {
      ok: true;
      /** Tasks that are back as they were. A task the batch created is removed again. */
      undone: string[];
      /** Left alone. `latest` is the task as it is now, if the viewer can still see it. */
      skipped: { id: string; latest: Task | null }[];
    }
  | { ok: false; reason: "invalid" | "not_found" };

/**
 * Reverses every change made from one chat message, for the person who sent it.
 * A task that anything else has changed since is skipped, so nobody's work is lost.
 */
export async function undoBatch(db: Database, viewer: Viewer, batchId: string): Promise<BatchUndo> {
  if (!z.uuid().safeParse(batchId).success) return { ok: false, reason: "invalid" };
  const inBatch = and(
    eq(activityLog.batchId, batchId),
    eq(activityLog.householdId, viewer.householdId),
    eq(activityLog.actorId, viewer.userId),
    eq(activityLog.itemType, "task"),
  );

  return db.transaction(async (tx): Promise<BatchUndo> => {
    const items = await tx.selectDistinct({ id: activityLog.itemId }).from(activityLog).where(inBatch);
    if (items.length === 0) return { ok: false, reason: "not_found" };
    const ids = items.map((item) => item.id).sort();

    // Lock every task first, always in the same order, so two undos can't block each other.
    const locked = await tx
      .select()
      .from(tasks)
      .where(and(inArray(tasks.id, ids), accessibleTo(viewer)))
      .orderBy(asc(tasks.id))
      .for("update");
    // Read after locking, so a second press sees what the first one did.
    const entries = await tx.select().from(activityLog).where(inBatch).orderBy(asc(activityLog.version));
    const current = await tx
      .select({ taskId: taskTags.taskId, tagId: taskTags.tagId })
      .from(taskTags)
      .where(inArray(taskTags.taskId, ids))
      .orderBy(asc(taskTags.tagId));

    const undone: string[] = [];
    const skipped: { id: string; latest: Task | null }[] = [];
    const restore: { row: TaggedRow; changes: Changes }[] = [];
    for (const id of ids) {
      const all = entries.filter((entry) => entry.itemId === id);
      // Changes approved after an earlier undo can still be undone, so start after the last one.
      const made = all.slice(all.findLastIndex((entry) => entry.action === "undo") + 1);
      if (made.length === 0) {
        undone.push(id); // Already done by an earlier press.
        continue;
      }
      const found = locked.find((task) => task.id === id);
      if (!found) {
        skipped.push({ id, latest: null });
        continue;
      }
      const row = { ...found, tagIds: current.filter((t) => t.taskId === id).map((t) => t.tagId) };
      // Every change adds one to the version, so a gap or a higher number means someone else changed it.
      const untouched = made.every((entry, i) => entry.version === row.version - (made.length - 1 - i));
      if (!untouched) {
        skipped.push({ id, latest: row.deletedAt ? null : toTask(row) });
        continue;
      }
      restore.push({ row, changes: changesToUndo(row, made) });
    }

    // Deleting a tag doesn't change a task's version, so a tag to put back may be gone.
    const wanted = [...new Set(restore.flatMap(({ changes }) => changes.tagIds ?? []))];
    const existing =
      wanted.length === 0
        ? []
        : await tx
            .select({ id: tags.id })
            .from(tags)
            .where(and(eq(tags.householdId, viewer.householdId), inArray(tags.id, wanted)))
            .orderBy(asc(tags.id))
            .for("key share");
    const kept = new Set(existing.map((tag) => tag.id));

    for (const { row, changes } of restore) {
      const tagIds = changes.tagIds?.filter((id) => kept.has(id));
      // A person pressed the button, so the undo is theirs, not Claude's.
      const by = { viewer, origin: { source: "user", batchId }, action: "undo" } as const;
      await save(tx, row, tagIds ? { ...changes, tagIds } : changes, by);
      undone.push(row.id);
    }
    return { ok: true, undone, skipped };
  });
}

/** The oldest value of each field the batch touched. `made` is in version order. */
function changesToUndo(row: TaggedRow, made: (typeof activityLog.$inferSelect)[]): Changes {
  if (made[0].action === "create") return { deletedAt: row.deletedAt ?? new Date() };
  const before: Snapshot = Object.assign({}, ...made.map((entry) => entry.before).reverse());
  const instant = (value: unknown) => (typeof value === "string" ? new Date(value) : null);
  if ("completedAt" in before) before.completedAt = instant(before.completedAt);
  if ("deletedAt" in before) before.deletedAt = instant(before.deletedAt);
  return before as Changes;
}
