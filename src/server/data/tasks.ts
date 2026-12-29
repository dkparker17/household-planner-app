import "server-only";
import { and, asc, desc, eq, gt, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { householdMembers, tasks } from "../db/schema";
import type { Database } from "../db/types";
import type { Viewer } from "./viewer";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Row = typeof tasks.$inferSelect;

/** What leaves the server. Household and deletion details stay behind. */
export type Task = Pick<
  Row,
  "id" | "ownerId" | "assigneeId" | "visibility" | "title" | "notes" | "dueDate" | "priority" | "version"
> & { completedAt: string | null };

/** A task in a list. Its page can be long, so it is loaded only when the task is opened. */
export type TaskSummary = Omit<Task, "notes"> & { hasNotes: boolean };

export type Refusal =
  /** Doesn't exist, was deleted, or is private to someone else. Never says which. */
  | { ok: false; reason: "not_found" }
  /** Changed since the caller last saw it. Carries the latest version to show. */
  | { ok: false; reason: "conflict"; latest: Task }
  | { ok: false; reason: "invalid" | "owner_only" | "must_be_shared" | "unknown_assignee" };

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
};

// Strict, so a caller that sends an owner or household is refused rather than ignored.
const newTask = z.strictObject({
  ...fields,
  notes: fields.notes.default(""),
  dueDate: fields.dueDate.default(null),
  priority: fields.priority.default("normal"),
  assigneeId: fields.assigneeId.default(null),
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
};

function toTask(row: Row): Task {
  const { id, ownerId, assigneeId, visibility, title, notes, dueDate, priority, version } = row;
  const completedAt = row.completedAt?.toISOString() ?? null;
  return { id, ownerId, assigneeId, visibility, title, notes, dueDate, priority, version, completedAt };
}

/** The permission rule. Every query on tasks in this file goes through it. */
const accessibleTo = (viewer: Viewer) =>
  and(
    eq(tasks.householdId, viewer.householdId),
    or(eq(tasks.visibility, "shared"), eq(tasks.ownerId, viewer.userId)),
  );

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
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, id), accessibleTo(viewer), isNull(tasks.deletedAt)));
  return row ? { ok: true, task: toTask(row) } : { ok: false, reason: "not_found" };
}

/**
 * Finds a task the viewer may use and locks it until the transaction ends. If
 * someone else is changing it, this waits, then Postgres applies the access
 * filter again to the new state.
 */
async function lockTask(tx: Tx, viewer: Viewer, id: string, state: "current" | "deleted") {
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
  return row;
}

async function save(tx: Tx, row: Row, values: Partial<typeof tasks.$inferInsert>): Promise<Task> {
  const [saved] = await tx
    .update(tasks)
    .set({ ...values, version: row.version + 1 })
    .where(eq(tasks.id, row.id)) // Already checked and locked by lockTask.
    .returning();
  return toTask(saved);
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

export async function createTask(db: Database, viewer: Viewer, input: NewTask): Promise<Result> {
  const parsed = newTask.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const values = { ...parsed.data, householdId: viewer.householdId, ownerId: viewer.userId };

  const refusal = await checkAssignment(db, viewer, values);
  if (refusal) return refusal;
  const [row] = await db.insert(tasks).values(values).returning();
  return { ok: true, task: toTask(row) };
}

/** Edits a task, including who it is assigned to and whether it is shared. */
export async function updateTask(
  db: Database,
  viewer: Viewer,
  id: string,
  seenVersion: number,
  input: TaskChanges,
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
    const refusal = await checkAssignment(tx, viewer, next);
    if (refusal) return refusal;
    return { ok: true, task: await save(tx, row, changes.data) };
  });
}

/** Needs no version: "this is done" stays true whatever else was edited. */
export async function setTaskCompleted(
  db: Database,
  viewer: Viewer,
  id: string,
  completed: boolean,
): Promise<ToggleResult> {
  if (!taskId.safeParse(id).success || typeof completed !== "boolean") return { ok: false, reason: "invalid" };
  return db.transaction(async (tx): Promise<ToggleResult> => {
    const row = await lockTask(tx, viewer, id, "current");
    if (!row) return { ok: false, reason: "not_found" };
    // Both people ticking the same task is fine. The first time is kept.
    if ((row.completedAt !== null) === completed) return { ok: true, task: toTask(row), changed: false };
    const task = await save(tx, row, { completedAt: completed ? new Date() : null });
    return { ok: true, task, changed: true };
  });
}

/** Hides the task rather than erasing it, so it can be undone. */
export async function deleteTask(db: Database, viewer: Viewer, id: string): Promise<Result> {
  if (!taskId.safeParse(id).success) return { ok: false, reason: "invalid" };
  return db.transaction(async (tx): Promise<Result> => {
    const row = await lockTask(tx, viewer, id, "current");
    if (!row) return { ok: false, reason: "not_found" };
    return { ok: true, task: await save(tx, row, { deletedAt: new Date() }) };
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
    return { ok: true, task: await save(tx, row, undone) };
  });
}
