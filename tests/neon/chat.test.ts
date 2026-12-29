import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { decide, finishMessage, holdChanges, MESSAGES_PER_DAY, startMessage } from "@/server/data/chat";
import { createTask, updateTask } from "@/server/data/tasks";
import type { Viewer } from "@/server/data/viewer";
import { activityLog, chatMessages } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { addHousehold } from "../helpers/household";
import { createNeonTestDb } from "../helpers/neon";

let a: Database;
let b: Database;
let drop: () => Promise<void>;
let alex: Viewer;

beforeAll(async () => {
  const neon = await createNeonTestDb(2);
  [a, b] = neon.instances;
  drop = neon.drop;
});
afterAll(() => drop?.());
beforeEach(async () => {
  [alex] = await addHousehold(a, "Alex", "Sam");
});

const send = (db: Database, id: string = crypto.randomUUID()) => startMessage(db, alex, { id, text: "Hi" });
const outcome = { reply: "Done", model: "fake", usage: { rounds: 1, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
const rounds = Array.from({ length: 10 }, (_, i) => i + 1);

it.each(rounds)("two messages sent at once can't both start (round %i)", async () => {
  const results = await Promise.all([send(a), send(b)]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(results).toContainEqual({ ok: false, reason: "busy" });
});

it.each(rounds)("the same message sent twice at once is saved once (round %i)", async () => {
  const id = crypto.randomUUID();
  const results = await Promise.all([send(a, id), send(b, id)]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(results).toContainEqual({ ok: false, reason: "already_sent" });
});

it("two messages at once can't pass the daily limit together", async () => {
  const row = { householdId: alex.householdId, userId: alex.userId, role: "user", content: "Hi", status: "done" } as const;
  await a.insert(chatMessages).values(Array.from({ length: MESSAGES_PER_DAY - 1 }, () => row));
  await Promise.all([send(a), send(b)]);
  expect(await a.select().from(chatMessages).where(eq(chatMessages.userId, alex.userId))).toHaveLength(MESSAGES_PER_DAY);
});

async function heldDeletion() {
  const task = await createTask(a, alex, { title: "Old", visibility: "shared" });
  const message = await send(a);
  if (!task.ok || !message.ok) throw new Error("setup failed");
  await holdChanges(a, alex, message.id, [{ action: "delete", taskId: task.task.id }]);
  await finishMessage(a, alex, message.id, outcome);
  const card = await a.query.chatConfirmations.findFirst({ where: (t, { eq }) => eq(t.messageId, message.id) });
  return { task: task.task, cardId: card!.id };
}
const deletions = async (id: string) =>
  (await a.select().from(activityLog).where(eq(activityLog.itemId, id))).filter((e) => e.action === "delete").length;

it.each(rounds)("pressing approve twice at once applies it once (round %i)", async () => {
  const { task, cardId } = await heldDeletion();
  const results = await Promise.all([decide(a, alex, cardId, true), decide(b, alex, cardId, true)]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(results).toContainEqual({ ok: false, reason: "decided" });
  expect(await deletions(task.id)).toBe(1);
});

it.each(rounds)("approve and decline at once give one clear outcome (round %i)", async () => {
  const { task, cardId } = await heldDeletion();
  const [approved, declined] = await Promise.all([decide(a, alex, cardId, true), decide(b, alex, cardId, false)]);
  expect([approved.ok, declined.ok].filter(Boolean)).toHaveLength(1);
  expect(await deletions(task.id)).toBe(approved.ok ? 1 : 0);
});

it("saving a task doesn't wait for that person's message to be saved", async () => {
  const task = await createTask(a, alex, { title: "Mine", visibility: "shared" });
  if (!task.ok) throw new Error(task.reason);
  const [message, edit, made] = await Promise.all([
    send(a),
    updateTask(b, alex, task.task.id, 1, { assigneeId: alex.userId }),
    createTask(b, alex, { title: "Another", visibility: "shared" }),
  ]);
  expect([message.ok, edit.ok, made.ok]).toEqual([true, true, true]);
});
