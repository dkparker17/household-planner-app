import "server-only";
import { and, count, desc, eq, gt, inArray, lt, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { chatConfirmations, chatMessages, householdMembers, tasks, type HeldChange } from "../db/schema";
import type { Database } from "../db/types";
import { accessibleTo } from "./access";
import { listBatches, type Activity, type Origin } from "./activity";
import {
  createTask,
  deleteTask,
  lockTasks,
  setTaskCompleted,
  updateTask,
  type NewTask,
  type Result,
  type TaskChanges,
} from "./tasks";
import type { Viewer } from "./viewer";

// Chats belong to one person. Every query here filters by user, not household.

export const MESSAGES_PER_DAY = 40;
/** Longer than any answer can take, so an answer cut off by a crash doesn't block the next message. */
const STUCK_AFTER = sql`interval '5 minutes'`;
const ONE_DAY = sql`interval '24 hours'`;
const REMEMBERED = 10;

/** Why an answer failed. The screen turns these into words. */
export type Problem =
  /** The key, credit or model needs the owner's attention. */
  | "setup"
  /** Busy, unreachable, or over the spending limit. */
  | "unavailable"
  | "declined"
  | "too_long"
  | "timeout"
  /** The server stopped before it finished. */
  | "interrupted"
  | "error";
export type Usage = { rounds: number; input: number; output: number; cacheRead: number; cacheWrite: number };

const newMessage = z.strictObject({
  id: z.uuid().toLowerCase(),
  text: z
    .string()
    .trim()
    .min(1)
    .max(4000)
    .refine((s) => !s.includes("\0"))
    // Half an emoji can't be sent to Claude.
    .transform((s) => s.toWellFormed()),
});
export type NewMessage = z.input<typeof newMessage>;
export type SendRefusal = { ok: false; reason: "invalid" | "already_sent" | "busy" | "daily_limit" };

const own = (viewer: Viewer) =>
  and(eq(chatMessages.householdId, viewer.householdId), eq(chatMessages.userId, viewer.userId));
const sent = (viewer: Viewer) => and(own(viewer), eq(chatMessages.role, "user"));

/** Saves a message if the person may send one now. One at a time, and a limit per 24 hours. */
export async function startMessage(
  db: Database,
  viewer: Viewer,
  input: NewMessage,
): Promise<{ ok: true; id: string; text: string } | SendRefusal> {
  const parsed = newMessage.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const { id, text } = parsed.data;

  return db.transaction(async (tx) => {
    // Makes this person's messages wait for each other, so two at once can't both pass the
    // checks. "No key update" still lets tasks that reference the member be saved.
    await tx
      .select({ userId: householdMembers.userId })
      .from(householdMembers)
      .where(eq(householdMembers.userId, viewer.userId))
      .for("no key update");

    const [existing] = await tx
      .select({ userId: chatMessages.userId })
      .from(chatMessages)
      .where(eq(chatMessages.id, id));
    if (existing) return { ok: false, reason: existing.userId === viewer.userId ? "already_sent" : "invalid" };

    const [working] = await tx
      .select({ id: chatMessages.id })
      .from(chatMessages)
      .where(
        and(
          sent(viewer),
          eq(chatMessages.status, "working"),
          gt(chatMessages.createdAt, sql`now() - ${STUCK_AFTER}`),
        ),
      )
      .limit(1);
    if (working) return { ok: false, reason: "busy" };

    const [{ today }] = await tx
      .select({ today: count() })
      .from(chatMessages)
      .where(and(sent(viewer), gt(chatMessages.createdAt, sql`now() - ${ONE_DAY}`)));
    if (today >= MESSAGES_PER_DAY) return { ok: false, reason: "daily_limit" };

    await tx.insert(chatMessages).values({
      id,
      householdId: viewer.householdId,
      userId: viewer.userId,
      role: "user",
      content: text,
      status: "working",
    });
    return { ok: true, id, text };
  });
}

type Outcome = { model: string; usage: Usage } & ({ reply: string } | { problem: Problem });

/** Saves how it went. Does nothing if that was already decided. */
export async function finishMessage(db: Database, viewer: Viewer, id: string, outcome: Outcome) {
  const failed = "problem" in outcome;
  await db.transaction(async (tx) => {
    const [message] = await tx
      .update(chatMessages)
      .set({
        status: failed ? "failed" : "done",
        problem: failed ? outcome.problem : null,
        model: outcome.model,
        usage: outcome.usage,
      })
      .where(and(sent(viewer), eq(chatMessages.id, id), eq(chatMessages.status, "working")))
      .returning({ id: chatMessages.id });
    if (!message || failed) return;
    await tx.insert(chatMessages).values({
      householdId: viewer.householdId,
      userId: viewer.userId,
      role: "assistant",
      content: outcome.reply,
      replyTo: id,
      status: "done",
    });
  });
}

/** Recent finished messages and replies, as words only, oldest first. */
export async function recentWords(db: Database, viewer: Viewer, beforeId: string) {
  const rows = await db
    .select({ id: chatMessages.id, text: chatMessages.content })
    .from(chatMessages)
    .where(
      and(
        sent(viewer),
        ne(chatMessages.id, beforeId),
        eq(chatMessages.status, "done"),
        gt(chatMessages.createdAt, sql`now() - ${ONE_DAY}`),
      ),
    )
    .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id))
    .limit(REMEMBERED);
  const replies = await repliesTo(db, viewer, rows.map((row) => row.id));
  return rows
    .reverse()
    .map((row) => ({ text: row.text, reply: replies.get(row.id) ?? "" }))
    .filter((exchange) => exchange.reply !== "");
}

async function repliesTo(db: Database, viewer: Viewer, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ replyTo: chatMessages.replyTo, content: chatMessages.content })
    .from(chatMessages)
    .where(and(own(viewer), inArray(chatMessages.replyTo, ids)));
  return new Map(rows.map((row) => [row.replyTo!, row.content]));
}

export type Confirmation = {
  id: string;
  status: "pending" | "approved" | "declined" | "expired";
  /** `title` is the task's title now, or null if the viewer can no longer see it. */
  changes: (HeldChange & { title: string | null })[];
};
/** One message, its reply, and what it did. `changes` come from the activity log, not from the reply. */
export type Exchange = {
  id: string;
  text: string;
  sentAt: string;
  status: "working" | "done" | "failed";
  problem: Problem | null;
  reply: string | null;
  changes: Activity[];
  confirmation: Confirmation | null;
};

/** The latest exchanges, oldest first. */
export async function listExchanges(db: Database, viewer: Viewer, only?: string): Promise<Exchange[]> {
  const rows = await db
    .select({
      id: chatMessages.id,
      text: chatMessages.content,
      sentAt: chatMessages.createdAt,
      status: chatMessages.status,
      problem: chatMessages.problem,
      stuck: sql<boolean>`${chatMessages.status} = 'working' and ${lt(chatMessages.createdAt, sql`now() - ${STUCK_AFTER}`)}`,
    })
    .from(chatMessages)
    .where(and(sent(viewer), only ? eq(chatMessages.id, only) : undefined))
    .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id))
    .limit(50);
  const ids = rows.map((row) => row.id);
  const [replies, batches, confirmations] = await Promise.all([
    repliesTo(db, viewer, ids),
    listBatches(db, viewer, ids),
    confirmationsFor(db, viewer, ids),
  ]);
  return rows.reverse().map(({ stuck, ...row }) => ({
    ...row,
    sentAt: row.sentAt.toISOString(),
    status: stuck ? "failed" : row.status,
    problem: stuck ? "interrupted" : (row.problem as Problem | null),
    reply: replies.get(row.id) ?? null,
    changes: batches.get(row.id) ?? [],
    confirmation: confirmations.get(row.id) ?? null,
  }));
}

/** Adds changes to the message's card. Nothing is changed until the person presses the button. */
export async function holdChanges(db: Database, viewer: Viewer, messageId: string, changes: HeldChange[]) {
  await db
    .insert(chatConfirmations)
    .values({ householdId: viewer.householdId, userId: viewer.userId, messageId, changes })
    .onConflictDoUpdate({
      target: chatConfirmations.messageId,
      set: { changes: sql`${chatConfirmations.changes} || excluded.changes` },
      setWhere: and(eq(chatConfirmations.userId, viewer.userId), eq(chatConfirmations.status, "pending")),
    });
}

const taskIds = (changes: HeldChange[]) =>
  [...new Set(changes.flatMap((change) => ("taskId" in change ? [change.taskId] : [])))].sort();

async function confirmationsFor(db: Database, viewer: Viewer, messageIds: string[]) {
  if (messageIds.length === 0) return new Map<string, Confirmation>();
  const rows = await db
    .select({
      id: chatConfirmations.id,
      messageId: chatConfirmations.messageId,
      status: chatConfirmations.status,
      changes: chatConfirmations.changes,
      expired: sql<boolean>`${lt(chatConfirmations.createdAt, sql`now() - ${ONE_DAY}`)}`,
    })
    .from(chatConfirmations)
    .where(and(eq(chatConfirmations.userId, viewer.userId), inArray(chatConfirmations.messageId, messageIds)));

  // Titles are read now, through the access filter, so a task hidden since then stays hidden.
  const ids = taskIds(rows.flatMap((row) => row.changes));
  const found =
    ids.length === 0
      ? []
      : await db
          .select({ id: tasks.id, title: tasks.title })
          .from(tasks)
          .where(and(inArray(tasks.id, ids), accessibleTo(viewer, tasks)));
  const titles = new Map(found.map((task) => [task.id, task.title]));
  return new Map(
    rows.map((row): [string, Confirmation] => [
      row.messageId,
      {
        id: row.id,
        status: row.status === "pending" && row.expired ? "expired" : row.status,
        changes: row.changes.map((change) => ({
          ...change,
          title: change.action === "create" ? String(change.input.title) : (titles.get(change.taskId) ?? null),
        })),
      },
    ]),
  );
}

export type Decision =
  | {
      ok: true;
      status: "approved" | "declined";
      /** Changes that could no longer be made, by position, with the reason. */
      refused: { index: number; reason: string }[];
    }
  | { ok: false; reason: "invalid" | "not_found" | "decided" | "expired" };

/**
 * The button press. Only the person who sent the message can decide, once, within a day.
 * Each change is checked again now, exactly as if they had made it on screen.
 */
export async function decide(db: Database, viewer: Viewer, id: string, approve: boolean): Promise<Decision> {
  if (!z.uuid().safeParse(id).success || typeof approve !== "boolean") return { ok: false, reason: "invalid" };
  return db.transaction(async (tx): Promise<Decision> => {
    const [held] = await tx
      .select({
        messageId: chatConfirmations.messageId,
        status: chatConfirmations.status,
        changes: chatConfirmations.changes,
        expired: sql<boolean>`${lt(chatConfirmations.createdAt, sql`now() - ${ONE_DAY}`)}`,
        working: sql<boolean>`${chatMessages.status} = 'working' and ${gt(chatMessages.createdAt, sql`now() - ${STUCK_AFTER}`)}`,
      })
      .from(chatConfirmations)
      .innerJoin(chatMessages, eq(chatMessages.id, chatConfirmations.messageId))
      .where(and(eq(chatConfirmations.id, id), eq(chatConfirmations.userId, viewer.userId)))
      .for("update", { of: chatConfirmations });
    // While Claude is still answering, the card may grow, so it can't be approved yet.
    if (!held || held.working) return { ok: false, reason: "not_found" };
    if (held.status !== "pending") return { ok: false, reason: "decided" };
    if (held.expired) return { ok: false, reason: "expired" };

    const status = approve ? "approved" : "declined";
    await tx
      .update(chatConfirmations)
      .set({ status, decidedAt: new Date() })
      .where(eq(chatConfirmations.id, id));
    if (!approve) return { ok: true, status, refused: [] };

    await lockTasks(tx, viewer, taskIds(held.changes));
    const origin: Origin = { source: "claude", batchId: held.messageId };
    const refused: { index: number; reason: string }[] = [];
    // Two approved changes to one task: the second should expect the version the first made.
    const moved = new Map<string, { from: number; to: number }>();
    for (const [index, change] of held.changes.entries()) {
      const result = await apply(tx, viewer, change, origin, moved);
      if (!result.ok) refused.push({ index, reason: result.reason });
    }
    return { ok: true, status, refused };
  });
}

async function apply(
  tx: Database,
  viewer: Viewer,
  change: HeldChange,
  origin: Origin,
  moved: Map<string, { from: number; to: number }>,
): Promise<Result> {
  if (change.action === "create") return createTask(tx, viewer, change.input as NewTask, origin);
  if (change.action === "delete") return deleteTask(tx, viewer, change.taskId, origin);
  const earlier = moved.get(change.taskId);
  if (change.action === "complete") {
    const result = await setTaskCompleted(tx, viewer, change.taskId, change.completed, origin);
    if (result.ok && result.changed) {
      moved.set(change.taskId, { from: earlier?.from ?? result.task.version - 1, to: result.task.version });
    }
    return result;
  }
  const version = earlier?.from === change.version ? earlier.to : change.version;
  const result = await updateTask(tx, viewer, change.taskId, version, change.changes as TaskChanges, origin);
  if (result.ok) moved.set(change.taskId, { from: change.version, to: result.task.version });
  return result;
}
